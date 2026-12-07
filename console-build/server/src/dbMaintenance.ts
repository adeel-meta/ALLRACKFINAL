import { unlinkSync } from "node:fs";
import { resolve } from "node:path";

export function clipsDir(dataDir: string): string {
  return resolve(dataDir, "clips");
}

export function removeClipFile(dataDir: string, clipName: string | null | undefined): void {
  if (!clipName) return;
  const safe = clipName.replace(/[^a-zA-Z0-9._-]/g, "");
  if (!safe) return;
  try {
    unlinkSync(resolve(clipsDir(dataDir), safe));
  } catch {
    // missing file is fine
  }
}