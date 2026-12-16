import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "./api";

type Activity = Awaited<ReturnType<typeof api.getRunActivity>>;
type Entry = Activity["events"][number];
type Decision = Activity["reviews"][number]["decision"];
const labels = { same: "Same person", different: "Different people", reset: "Use model estimate" };

function Evidence({ event }: { event: Entry }) {
  const [error, setError] = useState(false);
  const [portrait, setPortrait] = useState<string>();
  return <figure style={{ margin: 0, minWidth: 0 }}>
    <figcaption style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 6 }}>
      {portrait && <img src={portrait} alt="Tracked person at contact" width={38} height={58} style={{ objectFit: "contain" }} />}
      <div><b>{event.timeLabel} · {event.type === "take" ? "Pickup" : "Return"}</b>
        <div className="sub">{event.label.replace(/ · Live Lab$/, "")} · {event.pts > 0 ? "+" : ""}{event.pts} pts ({event.status})</div>
      </div>
    </figcaption>
    {event.clip && !error ? <video controls muted playsInline preload="metadata"
      style={{ width: "100%", background: "#000", borderRadius: 8 }}
      aria-label={event.type === "take" ? "Pickup clip" : "Return clip"}
      src={`./clips/${encodeURIComponent(event.clip)}`}
      onError={() => setError(true)}
      onLoadedMetadata={e => { e.currentTarget.currentTime = Math.min(event.offset, Math.max(0, e.currentTarget.duration - .1)); }}
      onSeeked={e => {
        const video = e.currentTarget;
        if (portrait || !event.box || Math.abs(video.currentTime - event.offset) > .2) return;
        const [x, y, r, b] = event.box as [number, number, number, number];
        if (r <= x || b <= y || !video.videoWidth) return;
        const canvas = document.createElement("canvas");
        canvas.width = Math.round((r-x) * video.videoWidth);
        canvas.height = Math.round((b-y) * video.videoHeight);
        canvas.getContext("2d")?.drawImage(video, -x * video.videoWidth, -y * video.videoHeight);
        setPortrait(canvas.toDataURL("image/jpeg"));
      }} /> : <p className="sub">Footage unavailable</p>}
  </figure>;
}

export function ActorActivity({ runId, eventId }: { runId: number; eventId: string }) {
  const client = useQueryClient();
  const queryKey = ["state", "actorActivity", runId];
  const activity = useQuery({ queryKey, queryFn: () => api.getRunActivity({ runId }),
    refetchInterval: query => query.state.data?.finalizing ? 2000 : false });
  const [note, setNote] = useState("");
  const [compare, setCompare] = useState(false);
  const events = activity.data?.events ?? [];
  const selected = events.find(e => e.id === eventId);
  const pair = selected?.takeId ? events.filter(e => e.takeId === selected.takeId) : [];
  const pickup = pair.find(e => e.type === "take");
  const returned = pair.find(e => e.type === "return");
  const history = activity.data?.reviews.filter(r => r.pickup === pickup?.id && r.returned === returned?.id) ?? [];
  const last = history[0];
  const save = useMutation({
    mutationFn: (decision: Decision) => api.reviewActorPair({
      runId, pickup: pickup!.id, returned: returned!.id, decision, revision: last?.id ?? 0, note: note.trim(),
    }),
    onSuccess: () => setNote(""),
    onSettled: () => client.invalidateQueries({ queryKey }),
  });
  if (activity.isError) return <button className="btn ghost sm" onClick={() => void activity.refetch()}>Retry loading activity</button>;
  if (!selected) return null;
  const related = events.filter(e => e.id === selected.id || (selected.identity && e.identity === selected.identity));
  const paired = pair.length === 2 && pickup && returned;
  const same = paired && (last && last.decision !== "reset" ? last.decision === "same"
    : !!pickup.identity && pickup.identity === returned.identity);
  const timeline = paired && last && last.decision !== "reset"
    ? events.filter(e => pair.includes(e) ? same || e === selected : related.includes(e)) : related;
  if (!paired && timeline.length < 2) return null;
  return <div className="card" style={{ padding: 12, fontSize: 13 }}>
    <b>Activity · Run #{runId}</b>
    <div className="sub" style={{ margin: "5px 0" }}>{timeline.map(e =>
      `${e.timeLabel} ${e.type === "take" ? "Pickup" : "Return"}`).join(" → ")}</div>
    {paired && <>
      <div>{last && last.decision !== "reset" ? `Reviewed · ${labels[last.decision]}`
        : same ? "Model estimate · same person" : "Identity match unconfirmed"}
        {returned.similarity != null && ` · Appearance similarity ${returned.similarity.toFixed(2)} / 1`}</div>
      <button type="button" className="btn ghost sm" style={{ marginTop: 8 }} aria-expanded={compare}
        onClick={() => setCompare(!compare)}>{compare ? "Close comparison" : "Compare pickup and return"}</button>
      {compare && <>
        <div style={{ display: "grid", gap: 10, margin: "12px 0", gridTemplateColumns: "repeat(auto-fit,minmax(min(180px,100%),1fr))" }}>
          <Evidence event={pickup} /><Evidence event={returned} />
        </div>
        <p className="sub">Review groups these two events for this run. Original track labels, member verification and points stay unchanged.</p>
        {pickup.status === "pending" && returned.status === "pending" && pickup.clip && returned.clip && <>
          <input aria-label="Reason for activity review" placeholder="Describe what you saw in both clips" value={note}
            style={{ width: "100%", margin: "8px 0" }} maxLength={300} onChange={e => setNote(e.target.value)} />
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
            {(["same", "different", "reset"] as const).map(value =>
              <button key={value} className="btn ghost sm" type="button" disabled={!note.trim() || save.isPending ||
                value === (last?.decision ?? "reset")} onClick={() => save.mutate(value)}>{labels[value]}</button>)}
          </div>
          {save.isError && <p role="alert">{save.error.message}</p>}
        </>}
        {!!history.length && <details style={{ marginTop: 8 }}><summary>Review history ({history.length})</summary>
          {history.map(r => <p key={r.id} style={{ overflowWrap: "anywhere" }}>
            {new Date(r.at).toLocaleString()} · {labels[r.decision]} · {r.note}</p>)}</details>}
      </>}
    </>}
  </div>;
}
