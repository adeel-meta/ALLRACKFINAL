import { existsSync, readdirSync, rmdirSync, unlinkSync } from "node:fs";
import { resolve } from "node:path";

export function resolveConsoleDataDir(spaceDir: string): string {
  if (process.env.CONSOLE_DATA_DIR) return resolve(spaceDir, process.env.CONSOLE_DATA_DIR);
  const exportData = resolve(spaceDir, "../console-export/data");
  if (existsSync(exportData)) return exportData;
  return resolve(spaceDir, "data");
}

export function removeMemberPhotos(spaceDir: string, memberId: number): void {
  const directory = resolve(resolveConsoleDataDir(spaceDir), "member-photos", String(memberId));
  if (!existsSync(directory)) return;
  for (const name of readdirSync(directory)) {
    try {
      unlinkSync(resolve(directory, name));
    } catch {
      /* already removed */
    }
  }
  try {
    rmdirSync(directory);
  } catch {
    /* non-empty or missing */
  }
}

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