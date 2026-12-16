import { expect, test } from "bun:test";
import { previewPersonColor, previewPersonLabel } from "../src/live/preview";
import { seekVideo } from "../src/live/videoPlayback";

test("dense person detections display their track when available", () => {
  expect(previewPersonLabel({ trackId: 12 })).toBe("Track 12");
  expect(previewPersonLabel({ trackId: 0 })).toBe("Track 0");
  expect(previewPersonLabel({ trackId: null })).toBe("Person");
  expect(previewPersonLabel({})).toBe("Person");
});

test("the first preview can decode at zero without a seeked event", async () => {
  const video = Object.assign(new EventTarget(), {
    currentTime: 0, readyState: 1, duration: 5, seeking: false, error: null,
  });
  const result = seekVideo(video as unknown as HTMLVideoElement, 0, undefined, 50, 0.005);
  video.readyState = 2;
  video.dispatchEvent(new Event("loadeddata"));
  await expect(result).resolves.toBeUndefined();
});

test("session identity and color follow people across tracks and pending previews", () => {
  const first = { trackId: 6, identity: "P6" };
  const pending = { trackId: 19, identity: null };
  const returned = { ...pending, identity: "P6" };
  expect(previewPersonLabel(first)).toBe("P6 · T6");
  expect(previewPersonLabel(pending)).toBe("Pending · T19");
  expect(previewPersonLabel(returned)).toBe("P6 · T19");
  expect(previewPersonColor(returned)).toBe(previewPersonColor(first));
  expect(previewPersonLabel(pending, { 19: "P6" })).toBe("P6 · T19");
  expect(previewPersonColor(pending, { 19: "P6" })).toBe(previewPersonColor(first));
});
