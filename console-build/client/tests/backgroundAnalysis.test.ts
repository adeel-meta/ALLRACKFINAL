import { expect, test } from "bun:test";
import { activeRackTask, startRackTask, subscribeRackTask } from "../src/live/backgroundAnalysis";

test("upload survives unsubscribe and a later subscriber can reattach", async () => {
  const original = globalThis.fetch;
  const id = "a".repeat(32);
  let resume!: () => void;
  const gate = new Promise<void>(resolve => { resume = resolve; });
  let sent = false;
  const first: string[] = [];
  const second: string[] = [];
  let background: unknown;
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    if (init?.method === "POST") {
      background = JSON.parse(String(init.body)).background;
      return Response.json({ id, backgroundEvents: true });
    }
    if (init?.method === "PUT") { await gate; sent = true; return Response.json({ status: "running" }); }
    if (url.endsWith("/result")) return Response.json({ frames: [], events: [] });
    return Response.json({ status: sent ? "done" : "running" });
  };
  try {
    const unsubscribe = subscribeRackTask(task => first.push(task.stage));
    const file = new File(["v"], "gym.mp4");
    const task = startRackTask(file, { sampleFps: 1 }, { w: 1, h: 1, dur: 1 },
      { runKey: "run-key", videoName: "gym.mp4" });
    unsubscribe();
    const previous = first.length;
    const reattach = subscribeRackTask(snapshot => second.push(snapshot.running ? "running" : "done"));
    resume();
    await task.promise;
    reattach();
    expect(first).toHaveLength(previous);
    expect(second[0]).toBe("running");
    expect(second.at(-1)).toBe("done");
    expect(activeRackTask()).toBe(task);
    expect(task.backgroundEvents).toBe(true);
    expect(background).toEqual({ runKey: "run-key", videoName: "gym.mp4" });
  } finally { resume(); globalThis.fetch = original; }
});
