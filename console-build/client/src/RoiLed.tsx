import { useMemo, useRef, useState } from "react";
import { Avatar, IMGS, memberPhotoUrl, toast, type State } from "./shared";

export function Roi() {
  const [wage, setWage] = useState(18);
  const [manual, setManual] = useState(214);
  const [after, setAfter] = useState(40.2);
  const [calc, setCalc] = useState({ wage: 18, manual: 214, after: 40.2 });

  const { hours, saved, net, bars } = useMemo(() => {
    const h = Math.max(0, calc.manual - calc.after);
    const s = h * calc.wage;
    const max = Math.max(calc.manual, calc.after) * 1.15;
    const H = 150;
    const base = 178;
    const list = [
      { l: "Manual rounds", v: calc.manual, c: "#b9c6e4" },
      { l: "Hybrid checks", v: Math.round(((calc.manual + calc.after) / 2) * 10) / 10, c: "#1e4fe0" },
      { l: "With ALL RACK", v: calc.after, c: "#0da678" },
    ].map((b, i) => ({ ...b, h: (b.v / max) * H, x: 90 + i * 150, base }));
    return { hours: h, saved: s, net: s - 300, bars: list };
  }, [calc]);

  return (
    <section>
      <div className="page-head">
        <div>
          <h1>Operational ROI &amp; Labor Reclamation</h1>
          <p className="sub">What automated rack compliance returns to the floor team</p>
        </div>
        <span className="chip green">Saves ${Math.round(saved).toLocaleString()}/mo</span>
      </div>

      <div className="grid-2r" style={{ marginBottom: 14 }}>
        <div className="card">
          <div className="card-head"><div><h3>Configure Labor Assumptions</h3><p className="sub">Adjust and recalculate the projection</p></div></div>
          <div style={{ padding: "0 18px 18px", display: "grid", gap: 13 }}>
            <div className="field">
              <label htmlFor="roiWage">Staff hourly rate (USD)</label>
              <input id="roiWage" type="number" min={1} step={0.5} value={wage} onChange={(e) => setWage(Number(e.target.value))} />
            </div>
            <div className="field">
              <label htmlFor="roiManual">Manual rack-duty hours / month (before)</label>
              <input id="roiManual" type="number" min={10} step={1} value={manual} onChange={(e) => setManual(Number(e.target.value))} />
            </div>
            <div className="field">
              <label htmlFor="roiAfter">Rack-duty hours / month (with ALL RACK)</label>
              <input id="roiAfter" type="number" min={0} step={0.1} value={after} onChange={(e) => setAfter(Number(e.target.value))} />
            </div>
            <button className="btn" style={{ justifyContent: "center" }}
              onClick={() => { setCalc({ wage, manual, after }); toast("Projection recalculated from your labor assumptions."); }}>
              Recalculate Projections
            </button>
            <p style={{ fontSize: 12, color: "var(--muted)", lineHeight: 1.55 }}>
              Projection assumes a $300/mo platform subscription. Labor figures are the operator&apos;s
              assumptions — change them to match the club&apos;s actual roster.
            </p>
          </div>
        </div>

        <div style={{ display: "grid", gap: 14 }}>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 14 }}>
            <div className="card kpi">
              <div className="micro">Hours Reclaimed <span>/ MO</span></div>
              <div className="num">{hours.toFixed(1)}</div>
              <div className="foot">Floor staff back on <b>member-facing work</b></div>
            </div>
            <div className="card kpi">
              <div className="micro">Labor Saved <span>GROSS</span></div>
              <div className="num green">${Math.round(saved).toLocaleString()}<span style={{ fontSize: 15, color: "var(--muted)" }}> / mo</span></div>
              <div className="foot">At <b>${calc.wage}/hr</b> loaded rate</div>
            </div>
            <div className="card kpi">
              <div className="micro">Net Benefit <span>AFTER SUB.</span></div>
              <div className="num">${Math.round(net).toLocaleString()}<span style={{ fontSize: 15, color: "var(--muted)" }}> / mo</span></div>
              <div className="foot">Net of the <b>$300/mo</b> platform fee</div>
            </div>
          </div>
          <div className="card">
            <div className="card-head"><div><h3>Rack-Duty Hours per Month</h3><p className="sub">Before, hybrid transition, and with ALL RACK live</p></div></div>
            <div style={{ padding: "2px 18px 14px" }}>
              <svg viewBox="0 0 540 210" width="100%" role="img" aria-label="Bar chart comparing monthly rack-duty hours before and after ALL RACK">
                <line x1="30" y1="178" x2="505" y2="178" stroke="var(--line2)" />
                {bars.map((b) => (
                  <g key={b.l}>
                    <rect x={b.x} y={b.base - b.h} width="76" height={b.h} rx="5" fill={b.c}><title>{`${b.l}: ${b.v} hrs/mo`}</title></rect>
                    <text x={b.x + 38} y={b.base - b.h - 9} textAnchor="middle" fontSize="13" fontWeight="800" fill="var(--ink)">{b.v}</text>
                    <text x={b.x + 38} y={b.base + 20} textAnchor="middle" fontSize="11.5" fontWeight="600" fill="var(--muted)">{b.l}</text>
                  </g>
                ))}
                <text x="30" y="198" fontSize="11" fill="var(--muted)" fontWeight="600">hrs / month</text>
              </svg>
            </div>
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 14 }}>
            <div className="card" style={{ overflow: "hidden" }}>
              <div className="evidence" style={{ height: 128, borderRadius: 0 }}>
                <img src={IMGS["rack-dark"]} alt="Dumbbell rack rows in the free-weights area" />
              </div>
              <div style={{ padding: "12px 16px" }}><b style={{ fontSize: 13.5 }}>Dumbbell Area</b><p style={{ fontSize: 12, color: "var(--muted)" }}>CAM 04 · 32 slots · occupancy live</p></div>
            </div>
            <div className="card" style={{ overflow: "hidden" }}>
              <div className="evidence" style={{ height: 128, borderRadius: 0 }}>
                <img src={IMGS["rack-closeup"]} alt="Close view of dumbbells seated in the rack" />
              </div>
              <div style={{ padding: "12px 16px" }}><b style={{ fontSize: 13.5 }}>Slot-Level Occupancy</b><p style={{ fontSize: 12, color: "var(--muted)" }}>cam04cctv-v1 · mAP50 0.982 on validation</p></div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

export function Led({ state }: { state: State }) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const members = [...state.members].filter((m) => m.showOnLed).sort((a, b) => b.pts - a.pts);
  const first = members[0];

  const fullscreen = () => {
    const el = wrapRef.current;
    if (el?.requestFullscreen) {
      el.requestFullscreen().catch(() =>
        toast("Fullscreen is not available in this view — the layout below is the LED screen."),
      );
    }
  };

  return (
    <section>
      <div className="page-head">
        <div>
          <h1>LED Leaderboard Display</h1>
          <p className="sub">The standings screen shown on the gym floor · updates live from member points</p>
        </div>
        <button className="btn" onClick={fullscreen}>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M8 3H5a2 2 0 0 0-2 2v3M16 3h3a2 2 0 0 1 2 2v3M8 21H5a2 2 0 0 1-2-2v-3M16 21h3a2 2 0 0 0 2-2v-3" /></svg>
          Fullscreen Display
        </button>
      </div>
      <div ref={wrapRef} className="led-fullscreen-wrap">
        {first ? (
          <div className="led-board">
            <div className="led-first">
              <span className="micro" style={{ color: "#9a6a00" }}>This Week&apos;s Leader</span>
              <span className="rank" style={{ marginTop: 10 }}>#01</span>
              <h3>{first.name}</h3>
              <p style={{ fontSize: 12, color: "var(--ink2)", fontWeight: 600 }}>{first.tier} member · {first.recoveries} recoveries</p>
              <div className="pts-big">{first.pts}<small> PTS</small></div>
              <div className="stats">
                <div><b>{first.recoveries}</b><span>Recoveries</span></div>
                <div><b>{first.rate.toFixed(1)}%</b><span>Compliance</span></div>
                {state.settings?.ledShowMisses && <div><b>{first.missed}</b><span>Missed re-racks</span></div>}
              </div>
            </div>
            <div className="led-podium">
              {members.slice(1, 3).map((m, i) => (
                <div className="led-card" key={m.id}>
                  <span className="rank2">#0{i + 2}</span>
                  <h3>{m.name}</h3>
                  <p className="led-meta">{m.tier} · {m.recoveries} recoveries · {m.rate.toFixed(1)}%{state.settings?.ledShowMisses && ` · ${m.missed} misses`}</p>
                  <div className="pts-big led-pts">{m.pts}<small> PTS</small></div>
                </div>
              ))}
            </div>
            <div className="led-list">
              {members.slice(3, 10).map((m, i) => (
                <div className="lr" key={m.id}>
                  <span className="rk">#{String(i + 4).padStart(2, "0")}</span>
                  <Avatar name={m.name} color={m.color} size={28}
                    src={memberPhotoUrl(m)} />
                  <b className="led-list-name">{m.name}{state.settings?.ledShowMisses && <small> · {m.missed} misses</small>}</b>
                  <span className={`chip ${m.pts >= 60 ? "green" : "gray"}`}>{m.pts} PTS</span>
                </div>
              ))}
            </div>
          </div>
        ) : (
          <div className="card" style={{ padding: 22 }}><p className="sub">No members are shown on the LED board yet.</p></div>
        )}
      </div>
      <p style={{ fontSize: 12.5, color: "var(--muted)", marginTop: 12 }}>
        Points come straight from the member standings — confirm an event or add a member and this board changes with it.
      </p>
    </section>
  );
}
