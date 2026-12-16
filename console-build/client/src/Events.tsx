import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "./api";
import { ActorActivity } from "./ActorActivity";
import { encodeMedia, releaseSource, stageSource, uploadEventClip } from "./live/media";
import { recordEventVideo } from "./live/videoPlayback";
import { eventClipRevision, isLiveProposal } from "./live/eventEvidence";
import {
Avatar,
fmtClock,
  memberColor,
  memberHasPortraits,
  memberPhotoUrl,
  MEMBER_PORTRAIT_POSES,
statusChip,
toast,
typeChip,
typeLabel,
type ConsoleEvent,
type State,
} from "./shared";

export function Events({ state }: { state: State }) {
  const queryClient = useQueryClient();
  const [runId, setRunId] = useState<number>();
  const [search, setSearch] = useState("");
  const [typeF, setTypeF] = useState("all");
  const [statusF, setStatusF] = useState("all");
  const [selId, setSelId] = useState<string | null>(null);
  const [videoError, setVideoError] = useState(false);
  const [clipRevision, setClipRevision] = useState(0);
  const [manualSelection, setManualSelection] = useState(false);
  const sourcePicker = useRef<HTMLInputElement>(null);
  const recoveryTarget = useRef<string | null>(null);
  const [assignment, setAssignment] = useState<{ eventId: string; memberId: number }>();
  const [page, setPage] = useState(0);
  const limit = 50;
  const params = {
    offset: page * limit, limit, runId, search: search.trim(),
    type: typeF === "all" ? undefined : typeF as ConsoleEvent["type"],
    status: statusF === "all" ? undefined : statusF as ConsoleEvent["status"],
  };
  const listing = useQuery({
    queryKey: ["state", "events", params],
    queryFn: () => api.listEvents(params),
    refetchInterval: 2000,
  });
  const filtered = listing.data?.events ?? [];
  const matched = listing.data?.matched ?? 0;
  const hasNext = (page + 1) * limit < matched;
  const changePage = (next: number) => {
    setPage(next);
    setSelId(null);
    setManualSelection(false);
  };
  useEffect(() => {
    if (!listing.data) return;
    const last = Math.max(0, Math.ceil(listing.data.matched / limit) - 1);
    if (page > last) { setPage(last); setSelId(null); }
  }, [listing.data, page]);

  const setStatus = useMutation({
    mutationFn: async (args: { eventId: string; memberId?: number; status: "confirmed" | "escalated" }) =>
      await api.setEventStatus(args),
    onSuccess: (_d, args) => {
      void queryClient.invalidateQueries({ queryKey: ["state"] });
      const idx = filtered.findIndex((e) => e.id === args.eventId);
      const nextPending = filtered.slice(idx + 1).find((e) => e.status === "pending")
        ?? filtered.find((e) => e.status === "pending" && e.id !== args.eventId);
      if (nextPending) { setManualSelection(true); setSelId(nextPending.id); }
      const evt = filtered.find((e) => e.id === args.eventId);
      toast(
        args.status === "confirmed"
          ? evt && evt.pts !== 0 && args.memberId
            ? "Event confirmed — points were applied to the member ledger."
            : "Event confirmed."
          : "Event marked for floor-staff review.",
      );
    },
    onError: (e) => toast(e instanceof Error ? e.message : "Could not update the event."),
  });

  const selected =
    filtered.find((e) => e.id === selId) ?? filtered[0];
  const selectedClipRevision = selected ? eventClipRevision(selected, clipRevision) : "";
  const provisional = !!selected && isLiveProposal(selected);
  const unmatchedReturn = selected?.type === "return" && selected.pts === 0
    && selected.source.includes("Matching pickup unresolved");

  const restoreClip = useMutation({
    mutationFn: async ({ eventId, file }: { eventId: string; file: File }) => {
      const metadata = await api.getEventClipSource({ eventId });
      if (file.name !== metadata.videoName) throw new Error(`Choose the original ${metadata.videoName} video for this event.`);
      let source: string | null = null;
      try {
        source = await stageSource(file, AbortSignal.timeout(600000));
        const clip = source
          ? await encodeMedia(source, "clip", AbortSignal.timeout(600000), { windows: metadata.windows })
          : await recordEventVideo(file, metadata.windows);
        await uploadEventClip(eventId, clip);
      } finally {
        if (source) await releaseSource(source);
      }
    },
    onSuccess: () => {
      setVideoError(false);
      setClipRevision(revision => revision + 1);
      toast("Event video saved. Review the original footage before confirming.");
    },
    onError: error => toast(error instanceof Error ? error.message : "Could not restore the event video."),
    onSettled: () => { void queryClient.invalidateQueries({ queryKey: ["state"] }); },
  });

  const memberId = assignment?.eventId === selected?.id ? assignment?.memberId : selected?.verifiedMemberId;
  const suggestedMember = selected?.status === "pending" && selected.suggestedMemberId
    ? state.members.find(m => m.id === selected.suggestedMemberId && m.faceEnrolled && m.trackAcross && m.scoringEnabled)
    : undefined;
  const profileMember = memberId ? state.members.find((m) => m.id === memberId) : suggestedMember;
  const selIndex = selected ? filtered.findIndex((e) => e.id === selected.id) : -1;
  const canAssignMember = !!selected
    && !provisional
    && selected.source.startsWith("Live Lab")
    && selected.status === "pending";
  const needsLiveLabMember = canAssignMember && selected.pts !== 0;
  const confirmBlockedReason = useMemo(() => {
    if (!selected || selected.status === "confirmed") return null;
    if (setStatus.isPending) return "Saving…";
    if (provisional) return "Confirmation will be available when the final clips are ready.";
    if (!selected.clip) return "Attach or save the event video before you can confirm scoring.";
    if (videoError) return "Replace the broken event video before confirming.";
    if (needsLiveLabMember && !memberId) return "Choose the gym member you verified in the footage.";
    return null;
  }, [selected, provisional, setStatus.isPending, videoError, needsLiveLabMember, memberId]);
  useEffect(() => { setVideoError(false); }, [selected?.id, selected?.clip, selectedClipRevision]);

  useEffect(() => {
    if (manualSelection && selId && filtered.some((e) => e.id === selId)) return;
    if (filtered[0]) setSelId(filtered[0].id);
  }, [filtered, selId, manualSelection]);

  const goRel = (delta: number) => {
    if (selIndex < 0 || !filtered.length) return;
    const next = filtered[selIndex + delta];
    if (next) { setManualSelection(true); setSelId(next.id); }
  };

  return (
    <section>
      <div className="page-head">
        <div>
          <h1>Compliance Events</h1>
          <p className="sub">Review evidence, confirm scoring, or escalate to floor staff</p>
        </div>
      </div>
      {listing.isError && <p role="alert">{listing.error instanceof Error ? listing.error.message : "Events could not be loaded."}</p>}
      <div className="grid-2">
        <div className="card">
          <div className="filterbar">
            <div className="search">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round"><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
              <input type="search" aria-label="Search events" placeholder="Search P7, Track 10, member, zone…"
                value={search} maxLength={160} onChange={(e) => { setSearch(e.target.value); changePage(0); }} />
            </div>
            <select aria-label="Filter by event type" value={typeF} onChange={(e) => { setTypeF(e.target.value); changePage(0); }}>
              <option value="all">All types</option>
              <option value="take">Pickup</option>
              <option value="return">Returned</option>
              <option value="missing">Not returned</option>
              <option value="restored">Restored</option>
            </select>
            <select aria-label="Filter by status" value={statusF} onChange={(e) => { setStatusF(e.target.value); changePage(0); }}>
              <option value="all">All statuses</option>
              <option value="pending">Pending</option>
              <option value="confirmed">Confirmed</option>
              <option value="escalated">Escalated</option>
            </select>
          </div>
          {runId != null && <div style={{ padding: "0 18px 10px" }}>
            <button type="button" className="btn ghost sm" onClick={() => { setRunId(undefined); changePage(0); }}>
              Run #{runId} · Show all runs
            </button>
          </div>}
          <div className="rows-head events-head">
            <span>Time</span><span>Member</span><span>Event</span><span>Status</span><span className="col-num">Pts</span>
          </div>
          <div>
            {filtered.map((e) => (
              <button key={e.id} className={`lrow events-row ${selected?.id === e.id ? "sel" : ""}`}
                onClick={() => { setManualSelection(true); setSelId(e.id); }} aria-label={`Inspect event ${e.id}`}>
                <span className="mono">{e.timeLabel}</span>
                <span className="who"><Avatar name={e.memberName} color={memberColor(state, e.memberName)} size={28}
                  src={memberPhotoUrl(state.members.find((m) => m.id === e.verifiedMemberId))} /><span>{e.memberName}</span></span>
                <span>{typeChip(e)}</span>
                <span>{isLiveProposal(e) && e.status === "pending" ? <span className="chip amber">Processing</span> : statusChip(e.status)}</span>
                <span className={`pts col-num ${e.status === "confirmed" ? (e.pts > 0 ? "pos" : e.pts < 0 ? "neg" : "") : "sub"}`}
                  aria-label={isLiveProposal(e) ? "Points pending" : `${e.status === "confirmed" ? "Applied" : "Proposed"} points ${e.pts}`}>
                  {isLiveProposal(e) ? "—" : `${e.pts > 0 ? "+" : ""}${e.pts}`}
                </span>
              </button>
            ))}
            {listing.isPending && <p className="sub" style={{ padding: "16px 18px" }}>Loading events…</p>}
            {listing.isError && <p role="alert" className="sub" style={{ padding: "16px 18px" }}>Could not load events. <button className="btn ghost sm" onClick={() => void listing.refetch()}>Retry</button></p>}
            {listing.isSuccess && filtered.length === 0 && (
              <p className="sub" style={{ padding: "16px 18px" }}>No events match these filters.</p>
            )}
          </div>
          <div style={{ padding: "10px 18px", fontSize: 12, color: "var(--muted)", fontWeight: 600 }}>
            {matched ? `Showing ${page * limit + 1}–${page * limit + filtered.length} of ${matched} events` : "Showing 0 events"}
            {(page > 0 || hasNext) && <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
              <button className="btn ghost sm" disabled={page === 0 || listing.isPending} onClick={() => changePage(page - 1)}>Previous page</button>
              <button className="btn ghost sm" disabled={!hasNext || listing.isPending} onClick={() => changePage(page + 1)}>Next page</button>
            </div>}
          </div>
        </div>

        <div className="card">
          {selected ? (
            <>
              <div className="card-head">
                <div>
                  <h3>{selected.id} · {typeLabel(selected.type)}{selected.runId != null && ` · Run #${selected.runId}`}</h3>
                  {selected.runId != null && runId == null && (
                    <button type="button" className="btn ghost sm" onClick={() => { setRunId(selected.runId!); changePage(0); }}>
                      Only this run
                    </button>
                  )}
                  <p className="sub">{selected.zone} · {selected.timeLabel}{unmatchedReturn ? " · Pickup not detected" : ` · source: ${selected.source}`}</p>
                </div>
                <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
                  <span className="micro" style={{ letterSpacing: 0 }}>
                    {selIndex >= 0 ? `${selIndex + 1} / ${filtered.length}` : ""}
                  </span>
                  <button type="button" className="btn ghost sm" disabled={selIndex <= 0} onClick={() => goRel(-1)}>Previous</button>
                  <button type="button" className="btn ghost sm" disabled={selIndex < 0 || selIndex >= filtered.length - 1} onClick={() => goRel(1)}>Next</button>
                  {provisional && selected.status === "pending" ? <span className="chip amber">Processing</span> : statusChip(selected.status)}
                </div>
              </div>
              <div style={{ padding: "0 18px 16px", display: "grid", gap: 14 }}>
                {provisional ? (
                  <div role="status" className="card" style={{ padding: 12, fontSize: 13 }}>
                    <b>{selected.runId == null ? "Matching people across the video…" : "Preparing final clips…"}</b>
                    <p className="sub">Track numbers identify segments of footage. One person can have several tracks.
                      A shared P label is the model’s estimate for this run. This page updates automatically.</p>
                  </div>
                ) : selected.runId != null && <ActorActivity key={selected.id} runId={selected.runId} eventId={selected.id} />}
                <div className="evidence evidence-box">
                  {selected.clip && !videoError ? (
                    <>
                      <video key={`${selected.id}:${selected.clip}:${selectedClipRevision}`} src={`./clips/${encodeURIComponent(selected.clip)}?v=${encodeURIComponent(selectedClipRevision)}`}
                        controls playsInline preload="auto" onError={() => setVideoError(true)} />
                      <p className="evidence-cap">
                        {unmatchedReturn ? "Video at the reported placement time. No matching pickup was detected." : "Original source footage for this event"}
                        {!selected.source?.includes("Source excerpts ") && selected.clipStart != null && selected.clipEnd != null
                          ? ` · ${fmtClock(selected.clipStart)}–${fmtClock(selected.clipEnd)}`
                          : ""}
                        {!unmatchedReturn && selected.source.startsWith("Live Lab") ? " · Review the frames: the clip alone does not verify the predicted event." : ""}
                      </p>
                    </>
                  ) : (
                    <div>
                      <p role="status">{videoError ? "The saved video could not be played." : "This event's video has not been saved yet."}</p>
                      <button className="btn ghost sm" disabled={restoreClip.isPending} onClick={() => {
                        recoveryTarget.current = selected.id;
                        sourcePicker.current?.click();
                      }}>{restoreClip.isPending ? "Saving event video…" : "Attach original video"}</button>
                      {restoreClip.isPending && <p className="sub">Keep this tab visible while the excerpts are prepared.</p>}
                      <input ref={sourcePicker} className="hidden" type="file" accept="video/*,.mkv,.webm" aria-label="Choose original event source video" onChange={event => {
                        const file = event.target.files?.[0];
                        const eventId = recoveryTarget.current;
                        event.currentTarget.value = "";
                        if (file && eventId) restoreClip.mutate({ eventId, file });
                      }} />
                      {restoreClip.isError && <p role="alert">{restoreClip.error instanceof Error ? restoreClip.error.message : "Video recovery failed."}</p>}
                    </div>
                  )}
                </div>
                <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                  <Avatar name={profileMember?.name ?? selected.memberName} color={profileMember?.color ?? memberColor(state, selected.memberName)} size={56}
                    src={memberPhotoUrl(profileMember)} />
                  <div>
                    <b style={{ fontSize: 14.5 }}>{profileMember?.name ?? selected.memberName}</b>
                    {(profileMember || needsLiveLabMember) && (
                      <p style={{ fontSize: 12, color: "var(--muted)" }}>{profileMember
                        ? `${memberId ? (selected.verifiedMemberId ? "Verified member" : "Selected member") : "Suggested member"} · #${profileMember.id}`
                        : "Choose the member you verified in the footage."}</p>
                    )}
                  </div>
                  <span className={`pts ${selected.status === "confirmed" ? (selected.pts > 0 ? "pos" : selected.pts < 0 ? "neg" : "") : "sub"}`}
                    style={{ marginLeft: "auto", fontSize: 16 }}>
                    {provisional ? "POINTS PENDING" : `${selected.pts > 0 ? "+" : ""}${selected.pts} ${selected.status === "confirmed" ? "PTS" : "PROPOSED PTS"}`}
                  </span>
                </div>
                <div className="kv">
                  <div><span>Equipment</span><b>{selected.equip}</b></div>
                  {!provisional && !unmatchedReturn && <>
                    <div><span>Detection confidence</span><b>{selected.conf > 0 ? Math.round(selected.conf * 100) + "%" : "Unavailable"}</b></div>
                    <div><span>Out-of-rack duration</span><b>{selected.dur}</b></div>
                    <div><span>Grace rule</span><b>{state.settings?.graceSeconds ?? 300} sec · Settings</b></div>
                  </>}
                </div>
                <p style={{ fontSize: 12.5, color: "var(--muted)", lineHeight: 1.6 }}>
                  {provisional ? "This is an initial clip. Pickup matching and proposed points will appear with the final evidence."
                    : selected.type === "take"
                    ? "Proposed pickup. No points are awarded for a TAKE. Review the video to verify it."
                    : selected.type === "missing"
                      ? "The grace period expired with the equipment still off the rack. Confirm to apply −1, or escalate for floor-staff review."
                    : selected.type === "restored"
                      ? "Equipment was put back after staff intervention. Confirming closes the loop on the original take."
                      : selected.pts === 0 ? "The placement has no verified pickup match. Confirming records the review at 0 points."
                      : "Lab output, pending frame verification. Confirm +1 only after the video shows the equipment being re-racked."}
                </p>
                {profileMember && memberHasPortraits(profileMember) && (
                  <div className="portrait-preview" aria-label="Saved member portraits">
                    {MEMBER_PORTRAIT_POSES.map((pose) => {
                      const url = memberPhotoUrl(profileMember, pose);
                      return url ? <img key={pose} src={url} alt={`${profileMember.name} ${pose} portrait`} /> : null;
                    })}
                  </div>
                )}
                <div style={{ display: "flex", gap: 9, flexWrap: "wrap", alignItems: "center" }}>
                  {canAssignMember && (
                    <div className="field" style={{ minWidth: 220, margin: 0 }}>
                      <label htmlFor="verified-member">Verified member</label>
                      <select
                        id="verified-member"
                        value={memberId ?? ""}
                        onChange={(e) => setAssignment({ eventId: selected.id, memberId: Number(e.target.value) })}
                      >
                        <option value="">Choose after reviewing footage</option>
                        {state.members.filter((m) => m.scoringEnabled).map((m) => (
                          <option key={m.id} value={m.id}>{m.name}</option>
                        ))}
                      </select>
                    </div>
                  )}
                  {suggestedMember && memberId !== suggestedMember.id && (
                    <button className="btn ghost" onClick={() => setAssignment({ eventId: selected.id, memberId: suggestedMember.id })}>
                      Use suggested member
                    </button>
                  )}
                  {confirmBlockedReason && selected.status !== "confirmed" && (
                    <p role="status" style={{ fontSize: 12, color: "var(--muted)", width: "100%" }}>{confirmBlockedReason}</p>
                  )}
                  <button className="btn green" disabled={!!confirmBlockedReason || selected.status === "confirmed"}
                    onClick={() => setStatus.mutate({ eventId: selected.id, status: "confirmed", memberId: memberId || undefined })}>
                    {selected.status === "confirmed" ? "Confirmed" : selected.pts === 0 ? "Confirm review" : "Confirm scoring"}
                  </button>
                  <button className="btn ghost" disabled={setStatus.isPending || selected.status === "escalated"}
                    onClick={() => setStatus.mutate({ eventId: selected.id, status: "escalated" })}>
                    {selected.status === "escalated" ? "Escalated" : "Mark for floor-staff review"}
                  </button>
                </div>
              </div>
            </>
          ) : (
            <p className="sub" style={{ padding: 18 }}>No event selected.</p>
          )}
        </div>
      </div>
    </section>
  );
}
