import { expect, test } from "bun:test";
import { latestPreview } from "../src/live/latestPreview";

test("slow previews keep painting matching samples with one request in flight", async () => {
  const requested: number[] = [];
  const painted: Array<[number, string]> = [];
  const disposed: string[] = [];
  const pending = new Map<number, (value: string) => void>();
  let active = 0;
  let maxActive = 0;
  const queue = latestPreview<{ done: number }, string>(async ({ done }) => {
    requested.push(done);
    active++;
    maxActive = Math.max(maxActive, active);
    const image = await new Promise<string>(resolve => pending.set(done, resolve));
    active--;
    return image;
  }, (sample, image) => painted.push([sample.done, image]), image => disposed.push(image));
  const tick = () => new Promise(resolve => setTimeout(resolve, 0));
  queue.offer({ done: 1 });
  queue.offer({ done: 2 });
  queue.offer({ done: 3 });
  expect(requested).toEqual([1]);
  pending.get(1)!("image-1");
  await tick();
  expect(painted).toEqual([[1, "image-1"]]);
  expect(requested).toEqual([1, 3]);
  queue.offer({ done: 4 });
  queue.offer({ done: 5 });
  pending.get(3)!("image-3");
  await tick();
  expect(requested).toEqual([1, 3, 5]);
  expect(painted).toEqual([[1, "image-1"], [3, "image-3"]]);
  queue.close();
  pending.get(5)!("image-5");
  await tick();
  expect(painted).toEqual([[1, "image-1"], [3, "image-3"]]);
  expect(disposed).toEqual(["image-1", "image-3", "image-5"]);
  expect(maxActive).toBe(1);
});

test("a failed sample reports the failure and can be retried when the decoder recovers", async () => {
  const painted: string[] = [];
  const failures: number[] = [];
  let failed = true;
  const queue = latestPreview<{ done: number }, string>(async () => {
    if (failed) throw new Error("decode failed");
    return "recovered";
  }, (_sample, image) => painted.push(image), () => {}, sample => failures.push(sample.done));
  queue.offer({ done: 4 });
  await new Promise(resolve => setTimeout(resolve, 0));
  expect(failures).toEqual([4]);
  failed = false;
  queue.offer({ done: 4 });
  await new Promise(resolve => setTimeout(resolve, 0));
  expect(painted).toEqual(["recovered"]);
  queue.close();
});
