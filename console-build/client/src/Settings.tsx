import { useEffect, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "./api";
import { toast, type Settings as SettingsT, type State } from "./shared";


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
  ledShowMisses: false,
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
  const [dirty, setDirty] = useState(false);


  useEffect(() => {
    if (state.settings && !dirty) setForm(state.settings);
  }, [state.settings, dirty]);

  const save = useMutation({
    mutationFn: async () => await api.saveSettings({ ...form, ptsPlus: 1, ptsMinus: -1 }),
    onSuccess: () => {
      setDirty(false);
      void queryClient.invalidateQueries({ queryKey: ["state"] });
      toast("Rules saved. New Evaluation runs use these defaults.");
    },
    onError: (e) => toast(e instanceof Error ? e.message : "Could not save settings."),
  });

  const num = (key: keyof SettingsT) => ({
    value: String(form[key] ?? ""),
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => {
      setDirty(true);
      setForm((f) => ({ ...f, [key]: e.target.value === "" ? 0 : Number(e.target.value) }));
    },
  });

  return (
    <section>
      <div className="page-head">
        <div>
          <h1>Equipment Rules &amp; Policies</h1>
          <p className="sub">Saved defaults for new Evaluation runs and the LED display</p>
        </div>
        <span className="chip green">Pipeline: cam04cctv-v1 · CAM 04</span>
      </div>

      <div className="grid-form">
        <div className="card">
          <div className="card-head"><div><h3>Grace Period &amp; Thresholds</h3><p className="sub">When a take becomes a violation</p></div></div>
          <div style={{ padding: "0 18px 14px" }}>
            <NumRow label="Re-rack grace period" sub="Past it, the taker scores −1; whoever re-racks scores +1 whenever it happens — returns have no time limit" unit="sec">
              <input type="number" aria-label="Re-rack grace period in seconds" min={10} max={900} step={1} {...num("graceSeconds")} />
            </NumRow>
            <NumRow label="Flicker hold time" sub="A new rack level must hold this long before it counts as an event" unit="sec">
              <input type="number" aria-label="Flicker hold time in seconds" min={0} max={60} step={1} {...num("holdSeconds")} />
            </NumRow>
            <NumRow label="Rack capacity (full)" sub="Count clamp for analysis; the camera calibration still uses 32 physical slots" unit="units">
              <input type="number" aria-label="Rack capacity in units" min={1} max={200} step={1} {...num("rackFull")} />
            </NumRow>
            <NumRow label="Detection confidence" sub="Minimum YOLO confidence for a dumbbell detection" unit="conf">
              <input type="number" aria-label="Detection confidence" min={0.01} max={1} step={0.01} {...num("confidence")} />
            </NumRow>
            <NumRow label="Borrow window" sub="Stored policy value; automatic borrowing review is not configured" unit="sec">
              <input type="number" aria-label="Borrow window in seconds" disabled {...num("borrowWindowSeconds")} />
            </NumRow>
          </div>
        </div>

        <div className="card">
          <div className="card-head"><div><h3>Pipeline Models &amp; Attribution</h3><p className="sub">Detect → State → Transition → Attribution → Score</p></div></div>
          <div style={{ padding: "0 18px 14px" }}>
            <div className="set-row"><div><b>Rack occupancy model</b><span>cam04cctv-v1 · val mAP50 0.982 · dumbbells + barbells = one equipment pool</span></div><span className="chip green">Active</span></div>
            <div className="set-row"><div><b>Carrying model (in-hand)</b><span>Carried dumbbell (v3 signal in Python) or a barbell at the person — type and weight don&apos;t matter</span></div><span className="chip green">Active</span></div>
            <div className="set-row">
              <div><b>Person attribution</b><span>ReID track and operator confirmation · required policy</span></div>
              <label className="switch"><input type="checkbox" aria-label="Person attribution" checked disabled /><span className="track" /></label>
            </div>
            <div className="set-row">
              <div><b>Inconclusive = no score</b><span>Unreliable attribution never auto-applies a demerit · required policy</span></div>
              <label className="switch"><input type="checkbox" aria-label="Inconclusive means no score" checked disabled /><span className="track" /></label>
            </div>
            <div className="set-row"><div><b>Scoring mode</b><span>How confirmed events move member standings (live backend rule)</span></div><span className="chip blue">{form.scoringMode}</span></div>
            <div className="set-row"><div><b>Daily digest</b><span>Saved digest details · automatic email delivery is not configured</span></div><span className="chip gray">{form.digestTime} · {form.digestEmail}</span></div>
          </div>
        </div>

        <div className="card">
          <div className="card-head"><div><h3>Scoring Mode &amp; Data</h3><p className="sub">Points, exports and retention</p></div></div>
          <div style={{ padding: "0 18px 14px" }}>
            <NumRow label="Return (re-rack)" sub="Points to whoever re-racks the equipment — taker or anyone else, no time limit" unit="pts">
              <input type="number" aria-label="Points for an on-time return" disabled {...num("ptsPlus")} />
            </NumRow>
            <NumRow label="Missed re-rack" sub="Points applied when the grace period expires" unit="pts">
              <input type="number" aria-label="Points for a missed re-rack" disabled {...num("ptsMinus")} />
            </NumRow>
            <div className="set-row">
              <div><b>Daily report export</b><span>Scheduled exports are not configured; export CSV from Dashboard</span></div>
              <label className="switch"><input type="checkbox" aria-label="Daily report export" checked={false} disabled /><span className="track" /></label>
            </div>
            <NumRow label="Evidence retention" sub="Automatic deletion is not configured; evidence is retained" unit="days">
              <input type="number" aria-label="Evidence retention in days" min={7} max={365} value={90} disabled />
            </NumRow>
          </div>
        </div>

        <div className="card">
          <div className="card-head"><div><h3>Escalation Rules</h3><p className="sub">What happens after a missed re-rack</p></div></div>
          <div style={{ padding: "0 18px 14px" }}>
            <div className="set-row">
              <div><b>Notify floor staff</b><span>Staff notifications are not configured; review escalations on Dashboard</span></div>
              <label className="switch"><input type="checkbox" aria-label="Notify floor staff" checked={false} disabled /><span className="track" /></label>
            </div>
            <NumRow label="Repeat-offender flag" sub="Automatic repeat-offender flags are not configured" unit="misses">
              <input type="number" aria-label="Repeat offender threshold in misses" min={2} max={10} value={3} disabled />
            </NumRow>
            <div className="set-row">
              <div><b>LED display shows misses</b><span>Show each member’s confirmed missed re-rack count on the LED board</span></div>
              <label className="switch"><input type="checkbox" aria-label="LED display shows misses" checked={form.ledShowMisses} onChange={(e) => { setDirty(true); setForm(f => ({ ...f, ledShowMisses: e.target.checked })); }} /><span className="track" /></label>
            </div>
          </div>
        </div>
      </div>

      <div className="savebar">
        <span>Save applies these defaults to future runs. Disabled controls describe fixed policies or unavailable automation.</span>
        <span style={{ display: "flex", gap: 9 }}>
          <button className="btn ghost" onClick={() => { setDirty(true); setForm(DEFAULTS); toast("Default values loaded into this form. Save Changes to apply them."); }}>Reset</button>
          <button className="btn" disabled={save.isPending} onClick={() => save.mutate()}>Save Changes</button>
        </span>
      </div>
    </section>
  );
}
