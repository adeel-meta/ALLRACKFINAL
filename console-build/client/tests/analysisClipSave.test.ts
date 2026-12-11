import { expect, test } from "bun:test";
import { saveAnalysisClip, saveAnalysisClips } from "../src/live/media";

test("a failed transfer does not prevent later videos and retry skips completed videos", async () => {
  const original = globalThis.fetch;
  const requests: string[] = [];
  let failing = true;
  const uploaded = new Set<string>();
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    if (init?.method === "HEAD") return new Response(null, { headers: { "Content-Type": "video/mp4" } });
    const id = /clips\/(.*?)\/analysis/.exec(url)![1]!;
    requests.push(id);
    if (id === "EV-2" && failing) return Response.json({ error: "Encoder unavailable" }, { status: 500 });
    return Response.json({ ok: true, clip: `${id}.mp4` });
  };
  const entries = [1, 2, 3].map(i => ({ id: `EV-${i}`, clip: `event-${i}.mp4` }));
  try {
    await expect(saveAnalysisClips(entries, "job", uploaded)).rejects.toThrow("2 of 3 event videos saved; 1 failed");
    expect([...uploaded]).toEqual(["EV-1", "EV-3"]);
    expect(requests).toEqual(["EV-1", "EV-2", "EV-3"]);
    failing = false;
    await saveAnalysisClips(entries, "job", uploaded);
    expect(requests).toEqual(["EV-1", "EV-2", "EV-3", "EV-2"]);
    expect(uploaded.size).toBe(3);
  } finally { globalThis.fetch = original; }
});

test("an uncertain clip POST gets one bounded idempotent retry", async () => {
  const original = globalThis.fetch;
  let posts = 0;
  globalThis.fetch = async (_input, init) => {
    if (init?.method === "HEAD") return new Response(null, { headers: { "Content-Type": "video/mp4" } });
    posts++;
    if (posts === 1) throw new TypeError("connection reset");
    return Response.json({ ok: true, clip: "EV-1.mp4" });
  };
  try {
    await saveAnalysisClip("EV-1", "job", "event-1.mp4");
    expect(posts).toBe(2);
  } finally { globalThis.fetch = original; }
});
