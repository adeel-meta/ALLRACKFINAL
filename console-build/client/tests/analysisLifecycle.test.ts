import { expect, test } from "bun:test";
import { analysisStage, monitorBackgroundSave } from "../src/live/analysisLifecycle";

test("missing save supervisor stops polling and exposes recovery", async () => {
  const updates: unknown[] = [];
  let polls = 0;
  await monitorBackgroundSave({ saving: true, runId: null, savedEvents: 0, error: null },
    async () => { polls++; return {}; }, state => updates.push(state), { wait: async () => {} });
  expect(polls).toBe(3);
  expect(updates).toEqual([expect.objectContaining({ saving: false, status: "supervisor_missing" })]);
});

test("sample completion and evidence completion have different stages", () => {
  expect(analysisStage({ status: "running", stage: "verifying_events" })).toContain("Verifying");
  expect(analysisStage({ status: "running", stage: "completing_evidence" })).toContain("Report ready");
});
