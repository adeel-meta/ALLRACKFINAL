/** Native summaries are small; older Python services may ignore the view query. */
export async function analysisSummary(
  get: (path: string) => Promise<Response | null>, path: string,
): Promise<Response | null> {
  let response = await get(`${path}?view=summary`);
  if (response && [400, 422].includes(response.status)) {
    await response.body?.cancel().catch(() => {});
    response = await get(path);
  }
  if (!response?.ok) return response;
  try {
    const value: unknown = await response.json();
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid report");
    const { frames, sampleCount, ...report } = value as Record<string, unknown>;
    if (!Array.isArray(frames)) throw new Error("Missing frame data");
    const count = sampleCount === undefined ? frames.length : sampleCount;
    if (typeof count !== "number" || !Number.isSafeInteger(count) || count < 0) throw new Error("Invalid sample count");
    return Response.json({ ...report, sampleCount: count, frames: [] },
      { headers: { "Cache-Control": "no-store" } });
  } catch {
    return Response.json({ error: "Could not read the saved analysis report." }, { status: 502 });
  }
}
