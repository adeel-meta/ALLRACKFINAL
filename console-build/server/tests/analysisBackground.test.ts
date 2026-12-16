import { expect, test } from "bun:test";
import { startBackgroundAnalysis } from "../src/analysisBackground";

test("background event is saved during inference and the same key is finalized", async () => {
  const meta = { runKey: crypto.randomUUID(), videoName: "CAM04.mp4" };
  const proposal = { liveKey: "return-one", t: 20, kind: "RETURN", trackId: 4, slot: 2, points: 0,
    windows: [{ start: 17, end: 25 }], clip: "live-aaaa.mp4" };
  let polls = 0;
  const trace: unknown[] = [];
  const { state, done } = startBackgroundAnalysis("a".repeat(32), meta, {}, {
    async get(path) {
      if (path.endsWith("/proposals")) {
        polls++;
        return Response.json({ status: polls <= 2 ? "running" : "done", reportReady: polls >= 2,
          events: [polls <= 2 ? proposal : { ...proposal, clip: "event-0.mp4", points: 1, scored: true }] });
      }
      if (path.endsWith("/report?view=summary")) return Response.json({ frames: [{}, {}], duration: 50,
        rawTransitions: 1, heldTransitions: 1, scoredPlus: 1, scoredMinus: 0,
        inconclusiveCount: 0, unconfirmedCount: 0, pendingCount: 0, netPoints: 1,
        events: [{ ...proposal, confirmed: true, identity: "P6" }, { ...proposal, confirmed: false, identity: "P8" }] });
      return new Response(path);
    },
    async saveEvent(event, clip, final) {
      expect(await clip.text()).toEndWith(event.clip!);
      trace.push([event.liveKey, final, event.points]);
    },
    async publishActors(actors) {
      trace.push(actors.map(a => [a.liveKey, a.identity]));
    },
    async saveReport(args) {
      expect(args).toMatchObject({ runKey: meta.runKey, sampleCount: 2, videoName: "CAM04.mp4" });
      trace.push("report");
      return 42;
    },
    async finishEvents(keys) { expect([...keys]).toEqual([proposal.liveKey]); },
    wait: async () => {},
  });
  await done;
  expect(trace).toEqual([["return-one", false, 0], [["return-one", "P6"]], "report", ["return-one", true, 1]]);
  expect(state).toEqual({ saving: false, runId: 42, savedEvents: 1, error: null, status: "saved" });
});

test.each(["failed", "cancelled", "expired"])("%s jobs finish previously saved proposals for review", async (ending) => {
  const proposal = { liveKey: "take-one", t: 17, kind: "TAKE", windows: [{ start: 14, end: 22 }], clip: "live-aaaa.mp4" };
  let polls = 0;
  const reconciliations: string[][] = [];
  const { state, done } = startBackgroundAnalysis("b".repeat(32), { runKey: crypto.randomUUID(), videoName: "CAM04.mp4" }, {}, {
    async get(path) {
      if (path.endsWith("/proposals")) {
        if (++polls === 1) return Response.json({ status: "running", reportReady: false, events: [proposal] });
        if (ending === "expired") return new Response(null, { status: 404 });
        return Response.json({ status: ending, reportReady: false, events: [] });
      }
      return new Response("previous clip");
    },
    async saveEvent(_, clip) { await clip.text(); },
    async saveReport() { throw new Error("No final report expected for this job"); },
    async finishEvents(keys) { reconciliations.push([...keys]); },
    wait: async () => {},
  });
  await done;
  expect(state).toMatchObject({ saving: false, runId: null, savedEvents: 1 });
  expect(state.status).toBe(ending === "cancelled" ? "saved" : "retryable_error");
  expect(reconciliations).toEqual([[]]);
});
