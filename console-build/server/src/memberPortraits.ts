import { lstatSync, readdirSync } from "node:fs";
import { resolve } from "node:path";

export type PortraitPose = "front" | "right" | "left";
export type PortraitMember = {
  id: number;
  photoFront: string;
  photoRight: string;
  photoLeft: string;
  faceEnrolled: boolean;
};
export const portraitColumn = (pose: PortraitPose) =>
  pose === "front" ? "photoFront" : pose === "right" ? "photoRight" : "photoLeft";
const PORTRAIT_FILE = /^(front|right|left)-[a-f0-9-]{36}\.jpg$/;

function portraitMtime(directory: string, filename: string, pose: PortraitPose): number | null {
  if (!filename.startsWith(`${pose}-`) || !PORTRAIT_FILE.test(filename)) return null;
  try {
    const info = lstatSync(resolve(directory, filename));
    return info.isFile() ? info.mtimeMs : null;
  } catch (error) {
    if (["ENOENT", "ENOTDIR"].includes((error as NodeJS.ErrnoException).code ?? "")) return null;
    throw error; // An unreadable mount must not silently clear all database references.
  }
}

/** Prefer a valid stored file; recover the newest file only when its reference is missing. */
export function findMemberPortrait(root: string, member: PortraitMember, pose: PortraitPose): string | null {
  const directory = resolve(root, String(member.id));
  const stored = member[portraitColumn(pose)];
  if (portraitMtime(directory, stored, pose) !== null) return stored;
  let names: string[];
  try { names = readdirSync(directory); }
  catch (error) {
    if (["ENOENT", "ENOTDIR"].includes((error as NodeJS.ErrnoException).code ?? "")) return null;
    throw error;
  }
  const candidates = names.flatMap(name => {
    const modified = portraitMtime(directory, name, pose);
    return modified === null ? [] : [{ name, modified }];
  });
  candidates.sort((a, b) => b.modified - a.modified || a.name.localeCompare(b.name));
  return candidates[0]?.name ?? null;
}

/** A single database patch reconciles missing, recovered and unchanged poses. */
export function memberPortraitUpdates(root: string, member: PortraitMember) {
  const updates: Partial<Omit<PortraitMember, "id">> = {};
  let hasAny = false;
  for (const pose of ["front", "right", "left"] as const) {
    const column = portraitColumn(pose);
    const filename = findMemberPortrait(root, member, pose) ?? "";
    hasAny ||= Boolean(filename);
    if (member[column] !== filename) updates[column] = filename;
  }
  if (member.faceEnrolled !== hasAny) updates.faceEnrolled = hasAny;
  return updates;
}
