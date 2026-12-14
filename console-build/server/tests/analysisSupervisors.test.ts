import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AnalysisSupervisors } from "../src/analysisSupervisors";

const report = { frames: [], sampleCount: 2765, duration: 553, rawTransitions: 0, heldTransitions: 0,
  scoredPlus: 0, scoredMinus: 0, inconclusiveCount: 0, unconfirmedCount: 0, pendingCount: 0, netPoints: 0, events: [] };

async function until(check: () => boolean) {
  const end = Date.now() + 3000;
  while (!check() && Date.now() < end) await Bun.sleep(5);
  expect(check()).toBe(true);
}

test("frontend restart recovers the same run without saving its report twice", async () => {
  const directory = await mkdtemp(join(tmpdir(), "rack-supervisors-"));
  const id = "a".repeat(32);
  let finished = false;
  let saves = 0;
  let reconciled = 0;
  const dependencies = () => ({
    get: async (path: string) => path.endsWith("/proposals")
      ? Response.json({ status: finished ? "done" : "running", events: [], reportReady: true, error: null })
      : Response.json(report),
    saveReport: async () => { saves++; return 7; },
    saveEvent: async () => {},
    finishEvents: async () => { reconciled++; },
    wait: async () => { await Bun.sleep(5); },
  });
  const before = new AnalysisSupervisors(directory, dependencies);
  const after = new AnalysisSupervisors(directory, dependencies);
  try {
    await before.create(id, { runKey: crypto.randomUUID(), videoName: "gym.webm" }, { sampleFps: 5 });
    await until(() => before.state(id)?.runId === 7);
    await before.shutdown();
    finished = true;
    await after.restore();
    await until(() => after.state(id)?.status === "saved");
    expect(after.state(id)?.runId).toBe(7);
    expect(saves).toBe(1);
    expect(reconciled).toBe(1);
  } finally {
    await before.shutdown();
    await after.shutdown();
    await rm(directory, { recursive: true, force: true });
  }
});
