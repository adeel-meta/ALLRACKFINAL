import { mkdir, open, readFile, readdir, rename, unlink } from "node:fs/promises";
import { resolve } from "node:path";
import { z } from "@hatch/space-sdk";
import { backgroundMetadata, startBackgroundAnalysis, type BackgroundCheckpoint,
  type BackgroundDependencies, type BackgroundMetadata, type BackgroundSave } from "./analysisBackground";

const jobIdShape = z.string().regex(/^[a-f0-9]{32}$/);
const stateShape = z.object({
  saving: z.boolean(), runId: z.number().int().positive().nullable(), savedEvents: z.number().int().nonnegative(),
  error: z.string().nullable(),
  status: z.enum(["save_pending", "saving", "saved", "retryable_error", "supervisor_missing"]),
});
const manifestShape = z.object({
  version: z.literal(1), jobId: jobIdShape, meta: backgroundMetadata,
  config: z.record(z.string(), z.unknown()), createdAt: z.number(), updatedAt: z.number(),
  checkpoint: z.object({ state: stateShape, revisions: z.array(z.tuple([z.string(), z.string()])) }),
});
type Manifest = z.infer<typeof manifestShape>;
type Entry = { manifest: Manifest; controller?: AbortController; watcher?: ReturnType<typeof startBackgroundAnalysis> };
type Dependencies = (id: string, meta: BackgroundMetadata, signal: AbortSignal) => BackgroundDependencies;

export const missingSupervisor = (): BackgroundSave => ({ saving: false, runId: null, savedEvents: 0,
  status: "supervisor_missing", error: "This run has no saved background-job metadata. Open its report to recover available results." });

/** One supervisor per job in the single Bun service, with durable recovery checkpoints.
 * PostgreSQL's existing run/event idempotency keys protect replay after a crash.
 */
export class AnalysisSupervisors {
  private readonly entries = new Map<string, Entry>();
  private readonly operations = new Map<string, Promise<unknown>>();
  constructor(private readonly directory: string, private readonly dependencies: Dependencies) {}

  private path(id: string) { return resolve(this.directory, `${jobIdShape.parse(id)}.json`); }

  private async write(manifest: Manifest) {
    await mkdir(this.directory, { recursive: true, mode: 0o700 });
    const target = this.path(manifest.jobId);
    const stage = `${target}.${crypto.randomUUID()}.tmp`;
    const file = await open(stage, "wx", 0o600);
    try {
      await file.writeFile(JSON.stringify(manifest));
      await file.sync();
    } finally { await file.close(); }
    try {
      await rename(stage, target);
      const directory = await open(this.directory, "r");
      try { await directory.sync(); } finally { await directory.close(); }
    } finally { await unlink(stage).catch(() => {}); }
  }

  private serial<T>(id: string, work: () => Promise<T>): Promise<T> {
    const result = (this.operations.get(id) ?? Promise.resolve()).catch(() => {}).then(work);
    this.operations.set(id, result);
    void result.finally(() => { if (this.operations.get(id) === result) this.operations.delete(id); }).catch(() => {});
    return result;
  }

  private start(entry: Entry) {
    const controller = new AbortController();
    const { manifest } = entry;
    entry.controller = controller;
    const watcher = startBackgroundAnalysis(manifest.jobId, manifest.meta, manifest.config, {
      ...this.dependencies(manifest.jobId, manifest.meta, controller.signal), signal: controller.signal,
      initial: manifest.checkpoint,
      checkpoint: async (checkpoint: BackgroundCheckpoint) => {
        const next = { ...entry.manifest, checkpoint, updatedAt: Date.now() };
        await this.write(next);
        entry.manifest = next;
      },
    });
    entry.watcher = watcher;
    return watcher.state;
  }

  /** Persist intent before returning the receipt or starting side effects. */
  async create(id: string, meta: BackgroundMetadata, config: Record<string, unknown>) {
    return this.serial(id, async () => {
      const previous = this.entries.get(id);
      if (previous) return previous.watcher?.state ?? previous.manifest.checkpoint.state;
      const manifest = manifestShape.parse({ version: 1, jobId: id, meta, config,
        createdAt: Date.now(), updatedAt: Date.now(), checkpoint: { revisions: [],
          state: { saving: true, status: "save_pending", runId: null, savedEvents: 0, error: null } } });
      await this.write(manifest);
      const entry = { manifest };
      this.entries.set(id, entry);
      return this.start(entry);
    });
  }

  async restore() {
    await mkdir(this.directory, { recursive: true, mode: 0o700 });
    for (const name of await readdir(this.directory)) {
      if (!/^[a-f0-9]{32}\.json$/.test(name)) continue;
      try {
        const manifest = manifestShape.parse(JSON.parse(await readFile(resolve(this.directory, name), "utf8")));
        if (`${manifest.jobId}.json` !== name) throw new Error("Job identity differs from its manifest filename");
        if (this.entries.has(manifest.jobId)) continue;
        const entry = { manifest };
        this.entries.set(manifest.jobId, entry);
        if (manifest.checkpoint.state.status !== "saved") this.start(entry);
      } catch (error) {
        console.error(`Could not restore analysis supervisor ${name}`, error);
      }
    }
  }

  state(id: string): BackgroundSave | undefined {
    const entry = this.entries.get(id);
    return entry?.watcher?.state ?? entry?.manifest.checkpoint.state;
  }

  async retry(id: string, restart = false): Promise<BackgroundSave | undefined> {
    return this.serial(id, async () => {
      const entry = this.entries.get(id);
      if (!entry) return undefined;
      if (entry.watcher?.state.saving) {
        if (!restart) return entry.watcher.state;
        entry.controller?.abort();
        await entry.watcher.done;
      }
      const checkpoint = entry.manifest.checkpoint;
      entry.manifest = { ...entry.manifest, updatedAt: Date.now(), checkpoint: {
        ...checkpoint, state: { ...checkpoint.state, saving: true, status: "save_pending", error: null },
      } };
      await this.write(entry.manifest);
      return this.start(entry);
    });
  }

  /** Stop local polling without cancelling Python or finalizing live proposals. */
  async shutdown() {
    for (const entry of this.entries.values()) entry.controller?.abort();
    await Promise.all([...this.entries.values()].map(entry => entry.watcher?.done));
  }
}
