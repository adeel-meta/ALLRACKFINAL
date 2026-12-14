import { expect, test } from "bun:test";
import { previewPersonLabel } from "../src/live/preview";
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
