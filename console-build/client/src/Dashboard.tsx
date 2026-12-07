import { useMemo, useState } from "react";
import {
Avatar,
IMGS,
downloadFile,
memberColor,
statusChip,
toast,
type State,
} from "./shared";

function Kpi({ label, tag, num, foot, tone }: { label: string; tag: string; num: string; foot: React.ReactNode; tone?: string }) {
  return (
    <div className="card kpi">
      <div className="micro">{label} <span>{tag}</span></div>
      <div className={`num ${tone ?? ""}`}>{num}</div>
      <div className="foot">{foot}</div>
    </div>
  );
}

function zoneCards(state: State) {
  const names = [...new Set(state.events.map((e) => e.zone))];
  return names.map((name) => {
    const ev = state.events.filter((e) => e.zone === name);
    const plus = ev.filter((e) => e.pts > 0).length;
    const minus = ev.filter((e) => e.pts < 0).length;
    const denom = plus + minus;
    return {
      name,
      events: ev.length,
      open: ev.filter((e) => e.status === "escalated" || e.status === "pending").length,
      pct: denom ? (plus / denom) * 100 : 0,
    };
  });
}

export function Dashboard({ state }: { state: State }) {
  const pending = state.events.filter((e) => e.status === "pending").length;
  const openEsc = state.events.filter((e) => e.status === "escalated").length;
  const plus = state.events.filter((e) => e.pts > 0).length;
  const minus = state.events.filter((e) => e.pts < 0).length;
  const total = state.events.length;
  const zones = zoneCards(state);

  const exportReport = () => {
    const rows = [
      "event_id,time,member,zone,equipment,type,status,points,confidence,duration",
      ...state.events.map((e) =>
        [e.id, e.timeLabel, e.memberName, e.zone, e.equip, e.type, e.status, e.pts, e.conf, e.dur]
          .map((v) => `"${String(v).replace(/"/g, '""')}"`)
          .join(","),
      ),
    ];
    downloadFile("all-rack-daily-report.csv", rows.join("\n"));
    toast("Daily compliance report exported as CSV.");
  };

  return (
    <section>
      <div className="page-head">
        <div>
          <h1>Compliance Report</h1>
          <p className="sub">{total ? `${total} events in the ledger` : "No events in the ledger yet"} · CAM 04 dumbbell rack</p>
        </div>
        <button className="btn" onClick={exportReport}>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 3v12M7 10l5 5 5-5" /><path d="M4 21h16" /></svg>
          Export Report
        </button>
      </div>

      <div className="kpis">
        <Kpi label="Total Events Logged" tag="LEDGER" num={String(total)}
          foot={<>From the <b>events</b> table</>} />
        <Kpi label="Compliant Returns" tag="+1 PTS" num={String(plus)} tone="green"
          foot={<><b>{total ? ((plus / total) * 100).toFixed(1) : "0"}%</b> of ledger events</>} />
        <Kpi label="Missed Re-racks" tag="−1 PTS" num={String(minus)} tone="red"
          foot={<>Scored <b>−1</b> in the ledger</>} />
        <Kpi label="Open Escalations" tag="REVIEW" num={String(openEsc)}
          foot={<><b>{pending}</b> awaiting confirmation</>} />
      </div>

      <p className="micro" style={{ margin: "2px 0 10px" }}>Equipment Zones</p>
      <div className="zones">
        {zones.length === 0 && <p className="sub">No zone activity yet. Events you confirm in a test show up here.</p>}
        {zones.map((z) => (
          <div className="card zone" key={z.name}>
            <h4>{z.name}</h4>
            <div className="pct">{z.pct.toFixed(1)}%</div>
            <div className="bar"><i style={{ width: `${z.pct}%` }} /></div>
            <div className="meta">
              <span>{z.events} events</span>
              <span>{z.open} open</span>
              <span style={{ color: "var(--green-dark)", fontWeight: 700 }}>● Live</span>
            </div>
          </div>
        ))}
      </div>

      <div className="card">
        <div className="card-head">
          <div><h3>Audit Ledger</h3><p className="sub">Every scored take &amp; return event, newest first</p></div>
          <span className="chip gray">{state.events.length} events</span>
        </div>
        <div className="rows-head ledger-head">
          <span>Time</span><span>Zone / Equipment</span><span>Member</span><span>Status</span><span className="col-num">Points</span>
        </div>
        <div>
          {state.events.map((e) => (
            <div className="lrow ledger-row" key={e.id}>
              <span className="mono">{e.timeLabel}</span>
              <span><b style={{ display: "block", fontSize: 13 }}>{e.zone}</b><span style={{ color: "var(--muted)", fontSize: 12 }}>{e.equip}</span></span>
              <span className="who"><Avatar name={e.memberName} color={memberColor(state, e.memberName)} size={28} /><span>{e.memberName}</span></span>
              <span>{statusChip(e.status)}</span>
              <span className={`pts col-num ${e.pts >= 0 ? "pos" : "neg"}`}>{e.pts >= 0 ? "+" : ""}{e.pts}</span>
            </div>
          ))}
          {state.events.length === 0 && <p className="sub" style={{ padding: "14px 18px" }}>No events yet.</p>}
        </div>
      </div>
    </section>
  );
}

export function History({ state }: { state: State }) {
  const [sel, setSel] = useState(0);
  const day = state.daily[sel] ?? state.daily[0];
  const trend = useMemo(() => [...state.daily].reverse().slice(-7), [state.daily]);
  const maxV = Math.max(
    1,
    ...trend.map((d) => d.plus + d.minus + Math.max(0, d.events - d.plus - d.minus)),
  );
  const totals = useMemo(
    () =>
      state.daily.reduce(
        (a, d) => ({
          events: a.events + d.events,
          plus: a.plus + d.plus,
          minus: a.minus + d.minus,
          other: a.other + Math.max(0, d.events - d.plus - d.minus),
        }),
        { events: 0, plus: 0, minus: 0, other: 0 },
      ),
    [state.daily],
  );
  const rangeLabel = useMemo(() => {
    if (!state.daily.length) return "No ledger days yet";
    const newest = state.daily[0]?.dateLabel ?? "";
    const oldest = state.daily[state.daily.length - 1]?.dateLabel ?? "";
    return newest === oldest ? newest : `${oldest} – ${newest}`;
  }, [state.daily]);
  const latestEsc = useMemo(
    () => state.events.find((e) => e.status === "escalated" || e.type === "missing"),
    [state.events],
  );

  const exportCsv = () => {
    const rows = [
      "date,events,compliant,violations,compliance_rate,status",
      ...state.daily.map((d) => [d.dateLabel, d.events, d.plus, d.minus, d.rate, d.status].join(",")),
    ];
    downloadFile("all-rack-history.csv", rows.join("\n"));
    toast("Compliance history exported as CSV.");
  };

  const donut = useMemo(() => {
    if (!day) return null;
    const total = Math.max(1, day.events);
    const ok = (day.plus / total) * 100;
    const bad = (day.minus / total) * 100;
    const awaiting = (Math.max(0, day.events - day.plus - day.minus) / total) * 100;
    const C = 2 * Math.PI * 52;
    return { ok, bad, awaiting, C };
  }, [day]);

  return (
    <section>
      <div className="page-head">
        <div>
          <h1>Compliance History</h1>
          <p className="sub">Daily logs from your compliance ledger · {rangeLabel}</p>
        </div>
        <button className="btn ghost" onClick={exportCsv}>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 3v12M7 10l5 5 5-5" /><path d="M4 21h16" /></svg>
          Download CSV
        </button>
      </div>

      <div className="kpis">
        <Kpi label="Total Events" tag="LEDGER" num={String(totals.events)} foot={<>Across <b>{state.daily.length}</b> logged days</>} />
        <Kpi label="Compliant" tag={totals.events ? `${((totals.plus / Math.max(1, totals.events)) * 100).toFixed(1)}%` : "—"} num={String(totals.plus)} tone="green" foot={<>Scored <b>+1</b> returns</>} />
        <Kpi label="Violations" tag={totals.events ? `${((totals.minus / Math.max(1, totals.events)) * 100).toFixed(1)}%` : "—"} num={String(totals.minus)} tone="red" foot={<>Missed re-racks <b>−1</b></>} />
        <Kpi label="Awaiting review" tag="PENDING" num={String(totals.other)} foot={<>Unscored or <b>pending</b> in daily logs</>} />
      </div>

      <div className="grid-2" style={{ marginBottom: 14 }}>
        <div className="card">
          <div className="card-head"><div><h3>Daily Activity Trend</h3><p className="sub">Compliant vs violation events · last 7 days</p></div></div>
          <div style={{ padding: "2px 18px 16px" }}>
            <svg viewBox="0 0 560 210" width="100%" role="img" aria-label="Bar chart of compliant versus violation events for the last 7 days">
              <line x1="34" y1="178" x2="540" y2="178" stroke="var(--line2)" />
              {trend.map((d, i) => {
                const x = 52 + i * 74;
                const wait = Math.max(0, d.events - d.plus - d.minus);
                const okH = (d.plus / maxV) * 140;
                const badH = (d.minus / maxV) * 140;
                const waitH = (wait / maxV) * 140;
                return (
                  <g key={d.dateLabel}>
                    <rect x={x} y={178 - okH} width="26" height={okH} rx="4" fill="var(--green)"><title>{`${d.dateLabel}: ${d.plus} compliant`}</title></rect>
                    <rect x={x + 29} y={178 - badH} width="26" height={badH} rx="4" fill="var(--red)"><title>{`${d.dateLabel}: ${d.minus} violations`}</title></rect>
                    <rect x={x + 58} y={178 - waitH} width="26" height={waitH} rx="4" fill="var(--amber)"><title>{`${d.dateLabel}: ${wait} awaiting review`}</title></rect>
                    <text x={x + 27} y={198} textAnchor="middle" fontSize="11" fontWeight="600" fill="var(--muted)">{d.dateLabel.replace(/^\w+, /, "")}</text>
                  </g>
                );
              })}
            </svg>
            <div style={{ display: "flex", gap: 18, fontSize: 12, color: "var(--muted)", fontWeight: 600 }}>
              <span><i style={{ display: "inline-block", width: 10, height: 10, borderRadius: 3, background: "var(--green)", marginRight: 6 }} />Compliant</span>
              <span><i style={{ display: "inline-block", width: 10, height: 10, borderRadius: 3, background: "var(--red)", marginRight: 6 }} />Violations</span>
              <span><i style={{ display: "inline-block", width: 10, height: 10, borderRadius: 3, background: "var(--amber)", marginRight: 6 }} />Awaiting review</span>
            </div>
          </div>
        </div>
        <div className="card">
          <div className="card-head"><div><h3>Latest escalations</h3><p className="sub">From your events ledger · CAM 04</p></div></div>
          <div style={{ padding: "0 18px 18px" }}>
            {latestEsc ? (
              <>
                <div className="evidence evidence-box">
                  <img src={IMGS[latestEsc.img] ?? IMGS["rack-closeup"]} alt={`Evidence for ${latestEsc.id}`} />
                </div>
                <p style={{ fontSize: 12.5, color: "var(--muted)", marginTop: 10 }}>
                  {latestEsc.id} · {latestEsc.memberName} · {latestEsc.equip} ({latestEsc.status})
                </p>
              </>
            ) : (
              <p className="sub" style={{ padding: "8px 0" }}>No escalated events in the ledger yet.</p>
            )}
          </div>
        </div>
      </div>

      <div className="grid-2">
        <div className="card">
          <div className="card-head"><div><h3>Daily Logs</h3><p className="sub">Tap a day to inspect it</p></div></div>
          <div className="rows-head daily-head">
            <span>Date</span><span className="col-num">Events</span><span className="col-num">+1</span><span className="col-num">−1</span><span className="col-num">Rate</span>
          </div>
          <div>
            {state.daily.length === 0 && <p className="sub" style={{ padding: "14px 18px" }}>No daily logs yet.</p>}
            {state.daily.map((d, i) => (
              <button className={`lrow day-row daily-row ${i === sel ? "sel" : ""}`} key={d.dateLabel}
                onClick={() => setSel(i)} aria-label={`Inspect ${d.dateLabel}`}>
                <b>{d.dateLabel}</b>
                <span className="col-num">{d.events}</span>
                <span className="pts pos col-num">+{d.plus}</span>
                <span className="pts neg col-num">−{d.minus}</span>
                <span className="col-num" style={{ fontWeight: 700 }}>{d.rate.toFixed(1)}%</span>
              </button>
            ))}
          </div>
        </div>
        <div className="card">
          <div className="card-head">
            <div><h3>{day ? `${day.dateLabel}, 2026` : "Day detail"}</h3><p className="sub">Day detail</p></div>
            {day && <span className="chip amber">{day.status}</span>}
          </div>
          {day && donut && (
            <div className="history-day-body">
              <div className="donut-wrap">
                <svg viewBox="0 0 130 130" width="118" height="118" role="img" aria-label={`Donut chart: ${donut.ok.toFixed(0)} percent compliant on ${day.dateLabel}`}>
                  <circle cx="65" cy="65" r="52" fill="none" stroke="var(--gray-soft)" strokeWidth="15" />
                  <circle cx="65" cy="65" r="52" fill="none" stroke="var(--amber)" strokeWidth="15"
                    strokeDasharray={`${(donut.awaiting / 100) * donut.C} ${donut.C}`} transform="rotate(-90 65 65)" />
                  <circle cx="65" cy="65" r="52" fill="none" stroke="var(--red)" strokeWidth="15"
                    strokeDasharray={`${(donut.bad / 100) * donut.C} ${donut.C}`}
                    strokeDashoffset={-(donut.awaiting / 100) * donut.C} transform="rotate(-90 65 65)" />
                  <circle cx="65" cy="65" r="52" fill="none" stroke="var(--green)" strokeWidth="15"
                    strokeDasharray={`${(donut.ok / 100) * donut.C} ${donut.C}`}
                    strokeDashoffset={-((donut.awaiting + donut.bad) / 100) * donut.C} transform="rotate(-90 65 65)" />
                  <text x="65" y="62" textAnchor="middle" fontSize="19" fontWeight="800" fill="var(--ink)">{day.rate.toFixed(1)}%</text>
                  <text x="65" y="80" textAnchor="middle" fontSize="9.5" fontWeight="700" fill="var(--muted)">COMPLIANT</text>
                </svg>
                <div style={{ display: "grid", gap: 8, fontSize: 13 }}>
                  <div><b>{day.events}</b> <span style={{ color: "var(--muted)" }}>total events</span></div>
                  <div><span className="pts pos">+{day.plus}</span> <span style={{ color: "var(--muted)" }}>compliant returns</span></div>
                  <div><span className="pts neg">−{day.minus}</span> <span style={{ color: "var(--muted)" }}>missed re-racks</span></div>
                  <div><b>{Math.max(0, day.events - day.plus - day.minus)}</b> <span style={{ color: "var(--muted)" }}>awaiting review</span></div>
                </div>
              </div>
              <p className="history-day-foot">
                Day status: <b>{day.status}</b> · Figures come from the daily log row, not demo data.
              </p>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
