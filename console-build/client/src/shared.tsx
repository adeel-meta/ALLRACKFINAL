import { useState } from "react";
import type { api } from "./api";
import { assetUrl } from "./assetUrl";
import rackCloseup from "./assets/rack-closeup.jpg";
import gymWide from "./assets/gym-wide.jpg";
import rackDark from "./assets/rack-dark.jpg";

export type State = Awaited<ReturnType<typeof api.getState>>;
export type Member = State["members"][number];
export type ConsoleEvent = State["events"][number];
export type DailyLog = State["daily"][number];
export type Settings = NonNullable<State["settings"]>;
export type EvalRunSummary = State["evalRuns"][number];
export type EvalResult = Awaited<ReturnType<typeof api.runEvaluation>>;
export type EvalEvent = EvalResult["events"][number];

export const IMGS: Record<string, string> = {
  "rack-closeup": assetUrl(rackCloseup),
  "gym-wide": assetUrl(gymWide),
  "rack-dark": assetUrl(rackDark),
};

export function toast(msg: string) {
  window.dispatchEvent(new CustomEvent("allrack-toast", { detail: msg }));
}

export function initials(name: string) {
  return name
    .replace(/\./g, "")
    .split(/\s+/)
    .map((w) => w[0] ?? "")
    .slice(0, 2)
    .join("")
    .toUpperCase();
}

export function fmtClock(sec: number) {
  const s = Math.max(0, Math.round(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

export function statusChip(status: string) {
  if (status === "confirmed") return <span className="chip green">Confirmed</span>;
  if (status === "escalated") return <span className="chip red">Escalated</span>;
  return <span className="chip amber">Pending</span>;
}

export function typeLabel(t: string) {
  if (t === "take") return "Pickup";
  return t === "return"
    ? "Return"
    : t === "missing"
      ? "Not returned"
      : "Restored";
}

export function typeChip(e: ConsoleEvent) {
  if (e.type === "return") return <span className="chip green">{typeLabel(e.type)}</span>;
  if (e.type === "missing") return <span className="chip red">{typeLabel(e.type)}</span>;
  return <span className="chip blue">{typeLabel(e.type)}</span>;
}

export function downloadFile(name: string, text: string, type = "text/csv") {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

export type PortraitPose = "front" | "right" | "left";
export const MEMBER_PORTRAIT_POSES: readonly PortraitPose[] = ["front", "right", "left"];

export function memberHasPortraits(
  member: Pick<Member, "faceEnrolled" | "photoFront" | "photoRight" | "photoLeft"> | null | undefined,
) {
  if (!member) return false;
  return Boolean(member.photoFront || member.photoRight || member.photoLeft);
}

export function memberPhotoUrl(
  member: Pick<Member, "id" | "faceEnrolled" | "photoFront" | "photoRight" | "photoLeft"> | null | undefined,
  pose?: PortraitPose,
) {
  if (!member || !memberHasPortraits(member)) return undefined;
  // Avatars use any available pose; explicit profile poses stay empty if absent.
  const selected = pose ?? (member.photoFront ? "front" : member.photoRight ? "right" : "left");
  const stored = selected === "front" ? member.photoFront : selected === "right" ? member.photoRight : member.photoLeft;
  if (!stored) return undefined;
  return `/member-photos/${member.id}/${selected}?v=${encodeURIComponent(stored)}`;
}

export function Avatar({ name, color, size = 34, src }: { name: string; color: string; size?: number; src?: string }) {
  const [failedSrc, setFailedSrc] = useState<string | undefined>();
  const showPhoto = Boolean(src) && src !== failedSrc;
  return (
    <span
      className="avatar"
      style={{ background: color, width: size, height: size, fontSize: size * 0.35, position: "relative", overflow: "hidden" }}
      aria-hidden="true"
    >
      {!showPhoto && initials(name)}
      {showPhoto && (
        <img src={src} alt="" onError={() => setFailedSrc(src)}
          style={{ position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "cover", borderRadius: "inherit" }} />
      )}
    </span>
  );
}

export function memberColor(state: State, name: string) {
  return state.members.find((m) => m.name === name)?.color ?? "#68779a";
}
