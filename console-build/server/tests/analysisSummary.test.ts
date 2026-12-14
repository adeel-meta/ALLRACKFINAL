import { expect, test } from "bun:test";
import { analysisSummary } from "../src/analysisSummary";

test("summary forwards the native view and preserves total sample count", async () => {
  const paths: string[] = [];
  const result = await analysisSummary(async path => {
    paths.push(path);
    return Response.json({ frames: [], sampleCount: 2765, events: [] });
  }, "/jobs/example/result");
  expect(paths).toEqual(["/jobs/example/result?view=summary"]);
  expect(await result!.json()).toEqual({ frames: [], sampleCount: 2765, events: [] });
});

test("older servers that ignore summary still return compact browser results", async () => {
  const result = await analysisSummary(async () => Response.json({ frames: [{}, {}], events: [] }), "/result");
  expect(await result!.json()).toEqual({ frames: [], sampleCount: 2, events: [] });
});
