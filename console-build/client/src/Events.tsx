import { useEffect, useMemo, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "./api";
import {
Avatar,
fmtClock,
memberColor,
statusChip,
toast,
typeChip,
typeLabel,
type ConsoleEvent,
type State,
} from "./shared";

export function Events({ state }: { state: State }) {
  const queryClient = useQueryClient();
  const [search, setSearch] = useState("");
  const [typeF, setTypeF] = useState("all");
  const [statusF, setStatusF] = useState("all");
  const [selId, setSelId] = useState<string | null>(null);
  const [videoError, setVideoError] = useState(false);

  const setStatus = useMutation({
    mutationFn: async (args: { eventId: string; status: "confirmed" | "escalated" }) =>
      await api.setEventStatus(args),
    onSuccess: (_d, args) => {
      void queryClient.invalidateQueries({ queryKey: ["state"] });
      const idx = filtered.findIndex((e) => e.id === args.eventId);
      const nextPending = filtered.slice(idx + 1).find((e) => e.status === "pending")
        ?? filtered.find((e) => e.status === "pending" && e.id !== args.eventId);
      if (nextPending) setSelId(nextPending.id);
      toast(
        args.status === "confirmed"
          ? "Event confirmed — points stand in the ledger."
          : "Event escalated to floor staff.",
      );
    },
    onError: (e) => toast(e instanceof Error ? e.message : "Could not update the event."),
  });

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return state.events.filter((e) => {
      if (typeF !== "all" && e.type !== typeF) return false;
      if (statusF !== "all" && e.status !== statusF) return false;
      if (q && !`${e.memberName} ${e.equip} ${e.zone} ${e.id}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [state.events, search, typeF, statusF]);

  const selected: ConsoleEvent | undefined =
    filtered.find((e) => e.id === selId) ?? filtered[0] ?? state.events[0];

  const selIndex = selected ? filtered.findIndex((e) => e.id === selected.id) : -1;
  useEffect(() => { setVideoError(false); }, [selected?.id, selected?.clip]);

  useEffect(() => {
    if (selId && filtered.some((e) => e.id === selId)) return;
    if (filtered[0]) setSelId(filtered[0].id);
  }, [filtered, selId]);

  const goRel = (delta: number) => {
    if (selIndex < 0 || !filtered.length) return;
    const next = filtered[selIndex + delta];
    if (next) setSelId(next.id);
  };

  return (
    <section>
      <div className="page-head">
        <div>
          <h1>Compliance Events</h1>
          <p className="sub">Review evidence, confirm scoring, or escalate to floor staff</p>
        </div>
      </div>
      <div className="grid-2">
        <div className="card">
          <div className="filterbar">
            <div className="search">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round"><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
              <input type="search" aria-label="Search events" placeholder="Search member, equipment, zone…"
                value={search} onChange={(e) => setSearch(e.target.value)} />
            </div>
            <select aria-label="Filter by event type" value={typeF} onChange={(e) => setTypeF(e.target.value)}>
              <option value="all">All types</option>
              <option value="take">Pickup</option>
              <option value="return">Returned</option>
              <option value="missing">Not returned</option>
              <option value="restored">Restored</option>
            </select>
            <select aria-label="Filter by status" value={statusF} onChange={(e) => setStatusF(e.target.value)}>
              <option value="all">All statuses</option>
              <option value="pending">Pending</option>
              <option value="confirmed">Confirmed</option>
              <option value="escalated">Escalated</option>
            </select>
          </div>
          <div className="rows-head events-head">
            <span>Time</span><span>Member</span><span>Event</span><span>Status</span><span className="col-num">Pts</span>
          </div>
          <div>
            {filtered.map((e) => (
              <button key={e.id} className={`lrow events-row ${selected?.id === e.id ? "sel" : ""}`}
                onClick={() => setSelId(e.id)} aria-label={`Inspect event ${e.id}`}>
                <span className="mono">{e.timeLabel}</span>
                <span className="who"><Avatar name={e.memberName} color={memberColor(state, e.memberName)} size={28} /><span>{e.memberName}</span></span>
                <span>{typeChip(e)}</span>
                <span>{statusChip(e.status)}</span>
                <span className={`pts col-num ${e.pts >= 0 ? "pos" : "neg"}`}>{e.pts >= 0 ? "+" : ""}{e.pts}</span>
              </button>
            ))}
            {filtered.length === 0 && (
              <p className="sub" style={{ padding: "16px 18px" }}>No events match these filters.</p>
            )}
          </div>
          <div style={{ padding: "10px 18px", fontSize: 12, color: "var(--muted)", fontWeight: 600 }}>
            Showing {filtered.length} of {state.events.length} events
          </div>
        </div>

        <div className="card">
          {selected ? (
            <>
              <div className="card-head">
                <div>
                  <h3>{selected.id} · {typeLabel(selected.type)}</h3>
                  <p className="sub">{selected.zone} · {selected.timeLabel} · source: {selected.source}</p>
                </div>
                <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
                  <span className="micro" style={{ letterSpacing: 0 }}>
                    {selIndex >= 0 ? `${selIndex + 1} / ${filtered.length}` : ""}
                  </span>
                  <button type="button" className="btn ghost sm" disabled={selIndex <= 0} onClick={() => goRel(-1)}>Previous</button>
                  <button type="button" className="btn ghost sm" disabled={selIndex < 0 || selIndex >= filtered.length - 1} onClick={() => goRel(1)}>Next</button>
                  {statusChip(selected.status)}
                </div>
              </div>
              <div style={{ padding: "0 18px 16px", display: "grid", gap: 14 }}>
                <div className="evidence evidence-box">
                  {selected.clip && !videoError ? (
                    <>
                      <video key={selected.id} src={`./clips/${encodeURIComponent(selected.clip)}`}
                        controls playsInline preload="auto" onError={() => setVideoError(true)} />
                      <p className="evidence-cap">
                        Recorded event video
                        {selected.clipStart != null && selected.clipEnd != null
                          ? ` · ${fmtClock(selected.clipStart)}–${fmtClock(selected.clipEnd)}`
                          : ""}
                      </p>
                    </>
                  ) : (
                    <p role="status">
                      {videoError ? "The saved video could not be played. Retry its upload from the Lab."
                        : "Video is not available yet. Finish saving this event in the Lab."}
                    </p>
                  )}
                </div>
                <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                  <Avatar name={selected.memberName} color={memberColor(state, selected.memberName)} size={38} />
                  <div>
                    <b style={{ fontSize: 14.5 }}>{selected.memberName}</b>
                    <p style={{ fontSize: 12, color: "var(--muted)" }}>Attributed by ByteTrack session ID · face match on file</p>
                  </div>
                  <span className={`pts ${selected.pts >= 0 ? "pos" : "neg"}`} style={{ marginLeft: "auto", fontSize: 16 }}>
                    {selected.pts >= 0 ? "+" : ""}{selected.pts} PTS
                  </span>
                </div>
                <div className="kv">
                  <div><span>Equipment</span><b>{selected.equip}</b></div>
                  <div><span>Detection confidence</span><b>{Math.round(selected.conf * 100)}%</b></div>
                  <div><span>Out-of-rack duration</span><b>{selected.dur}</b></div>
                  <div><span>Grace rule</span><b>{state.settings?.graceSeconds ?? 300} sec · Settings</b></div>
                </div>
                <p style={{ fontSize: 12.5, color: "var(--muted)", lineHeight: 1.6 }}>
                  {selected.type === "take"
                    ? "Proposed pickup. No points are awarded for a TAKE. Review the video to verify it."
                    : selected.type === "missing"
                    ? "The grace period expired with the equipment still off the rack. Confirm to let the −1 stand, or escalate so floor staff can locate and restore it."
                    : selected.type === "restored"
                      ? "Equipment was put back after staff intervention. Confirming closes the loop on the original take."
                      : "Lab output, pending frame verification. Confirm +1 only after the video shows the equipment being re-racked."}
                </p>
                <div style={{ display: "flex", gap: 9, flexWrap: "wrap" }}>
                  <button className="btn green" disabled={setStatus.isPending || selected.status === "confirmed" || !selected.clip || videoError}
                    onClick={() => setStatus.mutate({ eventId: selected.id, status: "confirmed" })}>
                    {selected.status === "confirmed" ? "Confirmed" : "Confirm scoring"}
                  </button>
                  <button className="btn ghost" disabled={setStatus.isPending || selected.status === "escalated"}
                    onClick={() => setStatus.mutate({ eventId: selected.id, status: "escalated" })}>
                    {selected.status === "escalated" ? "Escalated" : "Escalate to floor staff"}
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
