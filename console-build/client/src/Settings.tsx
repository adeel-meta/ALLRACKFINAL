import { useEffect, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { actionFields } from "@hatch/space-sdk/fields";
import { api } from "./api";
import type { Actions } from "../../server/src/actions";
import { toast, type Settings as SettingsT, type State } from "./shared";

const FIELDS = actionFields<typeof Actions>();

const DEFAULTS: SettingsT = {
  graceSeconds: 300,
  holdSeconds: 10,
  rackFull: 32,
  confidence: 0.25,
  ptsPlus: 1,
  ptsMinus: -1,
  borrowWindowSeconds: 300,
  digestTime: "06:00",
  digestEmail: "ops@apexfitness.com",
  scoringMode: "Incentive-Only",
};

function NumRow({ label, sub, children, unit }: { label: string; sub: string; children: React.ReactNode; unit: string }) {
  return (
    <div className="set-row">
      <div><b>{label}</b><span>{sub}</span></div>
      <span className="num-input">{children}<em>{unit}</em></span>
    </div>
  );
}

export function SettingsPage({ state }: { state: State }) {
  const queryClient = useQueryClient();
  const [form, setForm] = useState<SettingsT>(state.settings ?? DEFAULTS);
  const [attrib, setAttrib] = useState(true);
  const [inconclusive, setInconclusive] = useState(true);
  const [dailyExport, setDailyExport] = useState(true);
  const [retention, setRetention] = useState(90);
  const [notify, setNotify] = useState(true);
  const [repeat, setRepeat] = useState(3);
  const [ledMiss, setLedMiss] = useState(false);

  useEffect(() => {
    if (state.settings) setForm(state.settings);
  }, [state.settings]);

  const save = useMutation({
    mutationFn: async () => await api.saveSettings(form),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["state"] });
      toast("Rules saved — the live pipeline config and every Evaluation run now use them.");
    },
    onError: (e) => toast(e instanceof Error ? e.message : "Could not save settings."),
  });

  const num = (key: keyof SettingsT) => ({
    value: String(form[key] ?? ""),
    onChange: (e: React.ChangeEvent<HTMLInputElement>) =>
      setForm((f) => ({ ...f, [key]: e.target.value === "" ? 0 : Number(e.target.value) })),
  });

  return (
    <section>
      <div className="page-head">
        <div>
          <h1>Equipment Rules &amp; Policies</h1>
          <p className="sub">These rules drive the live pipeline — and the Evaluation page uses the same values</p>
        </div>
        <span className="chip green">Pipeline: cam04cctv-v1 · CAM 04</span>
      </div>

      <div className="grid-form">
        <div className="card">
          <div className="card-head"><div><h3>Grace Period &amp; Thresholds</h3><p className="sub">When a take becomes a violation</p></div></div>
          <div style={{ padding: "0 18px 14px" }}>
            <NumRow label="Re-rack grace period" sub="Past it, the taker scores −1; whoever re-racks scores +1 whenever it happens — returns have no time limit" unit="sec">
              <input type="number" aria-label="Re-rack grace period in seconds" {...FIELDS.saveSettings.graceSeconds} {...num("graceSeconds")} />
            </NumRow>
            <NumRow label="Flicker hold time" sub="A new rack level must hold this long before it counts as an event" unit="sec">
              <input type="number" aria-label="Flicker hold time in seconds" {...FIELDS.saveSettings.holdSeconds} {...num("holdSeconds")} />
            </NumRow>
            <NumRow label="Rack capacity (full)" sub="Counts above this are clamped — the rack cannot hold more" unit="units">
              <input type="number" aria-label="Rack capacity in units" {...FIELDS.saveSettings.rackFull} {...num("rackFull")} />
            </NumRow>
            <NumRow label="Detection confidence" sub="Minimum YOLO confidence for a dumbbell detection" unit="conf">
              <input type="number" aria-label="Detection confidence" {...FIELDS.saveSettings.confidence} {...num("confidence")} />
            </NumRow>
            <NumRow label="Borrow window" sub="Max time equipment may stay checked out before review (live backend rule)" unit="sec">
              <input type="number" aria-label="Borrow window in seconds" {...FIELDS.saveSettings.borrowWindowSeconds} {...num("borrowWindowSeconds")} />
            </NumRow>
          </div>
        </div>

        <div className="card">
          <div className="card-head"><div><h3>Pipeline Models &amp; Attribution</h3><p className="sub">Detect → State → Transition → Attribution → Score</p></div></div>
          <div style={{ padding: "0 18px 14px" }}>
            <div className="set-row"><div><b>Rack occupancy model</b><span>cam04cctv-v1 · val mAP50 0.982 · dumbbells + barbells = one equipment pool</span></div><span className="chip green">Active</span></div>
            <div className="set-row"><div><b>Carrying model (in-hand)</b><span>Carried dumbbell (v3 signal in Python) or a barbell at the person — type and weight don&apos;t matter</span></div><span className="chip green">Active</span></div>
            <div className="set-row">
              <div><b>Person attribution</b><span>ByteTrack session ID · mirror wall excluded from counting</span></div>
              <label className="switch"><input type="checkbox" aria-label="Person attribution" checked={attrib} onChange={(e) => setAttrib(e.target.checked)} /><span className="track" /></label>
            </div>
            <div className="set-row">
              <div><b>Inconclusive = no score</b><span>Unreliable attribution never auto-applies a demerit</span></div>
              <label className="switch"><input type="checkbox" aria-label="Inconclusive means no score" checked={inconclusive} onChange={(e) => setInconclusive(e.target.checked)} /><span className="track" /></label>
            </div>
            <div className="set-row"><div><b>Scoring mode</b><span>How confirmed events move member standings (live backend rule)</span></div><span className="chip blue">{form.scoringMode}</span></div>
            <div className="set-row"><div><b>Daily digest</b><span>Compliance digest emailed to operations</span></div><span className="chip gray">{form.digestTime} · {form.digestEmail}</span></div>
          </div>
        </div>

        <div className="card">
          <div className="card-head"><div><h3>Scoring Mode &amp; Data</h3><p className="sub">Points, exports and retention</p></div></div>
          <div style={{ padding: "0 18px 14px" }}>
            <NumRow label="Return (re-rack)" sub="Points to whoever re-racks the equipment — taker or anyone else, no time limit" unit="pts">
              <input type="number" aria-label="Points for an on-time return" {...FIELDS.saveSettings.ptsPlus} {...num("ptsPlus")} />
            </NumRow>
            <NumRow label="Missed re-rack" sub="Points applied when the grace period expires" unit="pts">
              <input type="number" aria-label="Points for a missed re-rack" {...FIELDS.saveSettings.ptsMinus} {...num("ptsMinus")} />
            </NumRow>
            <div className="set-row">
              <div><b>Daily report export</b><span>Audit ledger CSV generated every night at close</span></div>
              <label className="switch"><input type="checkbox" aria-label="Daily report export" checked={dailyExport} onChange={(e) => setDailyExport(e.target.checked)} /><span className="track" /></label>
            </div>
            <NumRow label="Evidence retention" sub="Flagged snapshots kept for review" unit="days">
              <input type="number" aria-label="Evidence retention in days" min={7} max={365} value={retention} onChange={(e) => setRetention(Number(e.target.value))} />
            </NumRow>
          </div>
        </div>

        <div className="card">
          <div className="card-head"><div><h3>Escalation Rules</h3><p className="sub">What happens after a missed re-rack</p></div></div>
          <div style={{ padding: "0 18px 14px" }}>
            <div className="set-row">
              <div><b>Notify floor staff</b><span>Open escalations appear on the Dashboard until resolved</span></div>
              <label className="switch"><input type="checkbox" aria-label="Notify floor staff" checked={notify} onChange={(e) => setNotify(e.target.checked)} /><span className="track" /></label>
            </div>
            <NumRow label="Repeat-offender flag" sub="Flag a member after this many misses in one day" unit="misses">
              <input type="number" aria-label="Repeat offender threshold in misses" min={2} max={10} value={repeat} onChange={(e) => setRepeat(Number(e.target.value))} />
            </NumRow>
            <div className="set-row">
              <div><b>LED display shows misses</b><span>Show negative events on the gym standings screen</span></div>
              <label className="switch"><input type="checkbox" aria-label="LED display shows misses" checked={ledMiss} onChange={(e) => setLedMiss(e.target.checked)} /><span className="track" /></label>
            </div>
          </div>
        </div>
      </div>

      <div className="savebar">
        <span>Saving applies the rules to the live pipeline configuration and to every Evaluation run on this console.</span>
        <span style={{ display: "flex", gap: 9 }}>
          <button className="btn ghost" onClick={() => { setForm(DEFAULTS); toast("Rules reset to the live backend defaults (300s grace · +1 to the re-racker / −1 to the taker)."); }}>Reset</button>
          <button className="btn" disabled={save.isPending} onClick={() => save.mutate()}>Save Changes</button>
        </span>
      </div>
    </section>
  );
}
