import { useRef, useState, type FormEvent } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { actionFields } from "@hatch/space-sdk/fields";
import { api } from "./api";
import type { Actions } from "../../server/src/actions";
import { Avatar, toast, type State } from "./shared";

const FIELDS = actionFields<typeof Actions>();

function Switch({ label, sub, checked, onChange }: { label: string; sub: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <div className="set-row">
      <div><b>{label}</b><span>{sub}</span></div>
      <label className="switch">
        <input type="checkbox" aria-label={label} checked={checked} onChange={(e) => onChange(e.target.checked)} />
        <span className="track" />
      </label>
    </div>
  );
}

export function MemberPage({ state, go }: { state: State; go: (p: string) => void }) {
  const queryClient = useQueryClient();
  const [name, setName] = useState("");
  const [nameErr, setNameErr] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [since, setSince] = useState("2026-11");
  const [tier, setTier] = useState<"Standard" | "Premium" | "Student" | "Off-Peak">("Standard");
  const [zone, setZone] = useState<"Dumbbell Rack Area" | "Barbell & Plate Area" | "Leg Press & Cable Area">("Dumbbell Rack Area");
  const [face, setFace] = useState(true);
  const [track, setTrack] = useState(true);
  const [scoring, setScoring] = useState(true);
  const [led, setLed] = useState(true);
  const [photo, setPhoto] = useState<string | null>(null);
  const photoRef = useRef<HTMLInputElement>(null);

  const add = useMutation({
    mutationFn: async () =>
      await api.addMember({
        name: name.trim(),
        tier,
        phone,
        email,
        memberSince: since,
        zone,
        faceEnrolled: face,
        trackAcross: track,
        scoringEnabled: scoring,
        showOnLed: led,
      }),
    onSuccess: (d) => {
      void queryClient.invalidateQueries({ queryKey: ["state"] });
      toast(`${d.name} enrolled — now on the LED leaderboard at 0 points.`);
      setName(""); setPhone(""); setEmail(""); setPhoto(null);
    },
    onError: (e) => toast(e instanceof Error ? e.message : "Could not add the member."),
  });

  const submit = (ev: FormEvent) => {
    ev.preventDefault();
    if (!name.trim()) {
      setNameErr("Enter the member's full name.");
      return;
    }
    setNameErr("");
    add.mutate();
  };

  const onPhoto = (f: File | undefined) => {
    if (!f) return;
    const url = URL.createObjectURL(f);
    setPhoto(url);
    toast("Photo attached for face enrollment (preview only — enrollment runs on the gym terminal).");
  };

  return (
    <section>
      <div className="page-head">
        <div>
          <h1>Add Gym Member</h1>
          <p className="sub">Enroll a member for camera-based rack compliance scoring</p>
        </div>
      </div>
      <form onSubmit={submit}>
        <div className="grid-form">
          <div className="card">
            <div className="card-head"><div><h3>Biometric Access</h3><p className="sub">Face reference used for person attribution</p></div></div>
            <div style={{ padding: "0 18px 18px" }}>
              <label className="drop" style={{ padding: "22px 14px" }}>
                <input ref={photoRef} type="file" accept="image/*" className="hidden" aria-label="Upload member photo"
                  onChange={(e) => onPhoto(e.target.files?.[0])} />
                {photo ? (
                  <img src={photo} alt="Uploaded member photo preview" style={{ maxHeight: 170, margin: "0 auto", borderRadius: 10 }} />
                ) : (
                  <>
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="5" width="18" height="15" rx="2" /><circle cx="12" cy="12" r="3.4" /><path d="M8.5 5 10 3h4l1.5 2" /></svg>
                    <b>Upload Member Photo</b><span>JPG or PNG · front-facing, good light</span>
                  </>
                )}
              </label>
              <Switch label="Face enrollment" sub="Required before scoring can be attributed" checked={face} onChange={setFace} />
              <Switch label="Track across cameras" sub="ByteTrack temporary ID within a session" checked={track} onChange={setTrack} />
            </div>
          </div>

          <div className="card">
            <div className="card-head"><div><h3>Personal Details</h3><p className="sub">Member identity &amp; contact</p></div></div>
            <div style={{ padding: "0 18px 18px", display: "grid", gap: 13 }}>
              <div className="field">
                <label htmlFor="mName">Full name</label>
                <input id="mName" {...FIELDS.addMember.name} placeholder="e.g. Ahmed Raza"
                  value={name} onChange={(e) => setName(e.target.value)} />
                {nameErr && <p className="err">{nameErr}</p>}
              </div>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
                <div className="field">
                  <label htmlFor="mPhone">Phone</label>
                  <input id="mPhone" {...FIELDS.addMember.phone} placeholder="03xx-xxxxxxx"
                    value={phone} onChange={(e) => setPhone(e.target.value)} />
                </div>
                <div className="field">
                  <label htmlFor="mSince">Member since</label>
                  <input id="mSince" type="month" value={since} onChange={(e) => setSince(e.target.value)} />
                </div>
              </div>
              <div className="field">
                <label htmlFor="mEmail">Email</label>
                <input id="mEmail" type="email" {...FIELDS.addMember.email} placeholder="member@example.com"
                  value={email} onChange={(e) => setEmail(e.target.value)} />
              </div>
            </div>
          </div>

          <div className="card">
            <div className="card-head"><div><h3>Account Rules</h3><p className="sub">How this member is scored</p></div></div>
            <div style={{ padding: "0 18px 18px" }}>
              <Switch label="Scoring enabled" sub="+1 on-time return · −1 missed re-rack" checked={scoring} onChange={setScoring} />
              <Switch label="Show on LED leaderboard" sub="Rank and points visible on the gym display" checked={led} onChange={setLed} />
              <div className="set-row">
                <div><b>Grace period</b><span>Uses the global rule from Settings</span></div>
                <span className="chip blue">{state.settings?.graceSeconds ?? 300} sec</span>
              </div>
            </div>
          </div>

          <div className="card">
            <div className="card-head"><div><h3>Tier &amp; Gym Access</h3><p className="sub">Membership plan and floor access</p></div></div>
            <div style={{ padding: "0 18px 18px", display: "grid", gap: 13 }}>
              <div className="field">
                <label htmlFor="mTier">Membership tier</label>
                <select id="mTier" value={tier} onChange={(e) => setTier(e.target.value as typeof tier)}>
                  <option>Standard</option><option>Premium</option><option>Student</option><option>Off-Peak</option>
                </select>
              </div>
              <div className="field">
                <label htmlFor="mZone">Home zone</label>
                <select id="mZone" value={zone} onChange={(e) => setZone(e.target.value as typeof zone)}>
                  <option>Dumbbell Rack Area</option><option>Barbell &amp; Plate Area</option><option>Leg Press &amp; Cable Area</option>
                </select>
              </div>
              <p style={{ fontSize: 12, color: "var(--muted)", lineHeight: 1.55 }}>
                New members start at <b style={{ color: "var(--ink2)" }}>0 points</b>. Points move only on
                attributed, confirmed events — inconclusive attributions are never auto-scored.
              </p>
            </div>
          </div>
        </div>

        <div className="savebar">
          <span>The member appears on the LED leaderboard and in event attribution as soon as they are added.</span>
          <span style={{ display: "flex", gap: 9 }}>
            <button type="button" className="btn ghost" onClick={() => go("dashboard")}>Cancel</button>
            <button type="submit" className="btn" disabled={add.isPending}>+ Add Member</button>
          </span>
        </div>
      </form>

      <div className="card" style={{ marginTop: 14 }}>
        <div className="card-head">
          <div><h3>Enrolled Members</h3><p className="sub">Currently scored by the pipeline</p></div>
          <span className="chip gray">{state.members.length} members</span>
        </div>
        <div className="rows-head" style={{ gridTemplateColumns: "1.6fr .8fr .7fr .7fr .8fr" }}>
          <span>Member</span><span>Tier</span><span>Returns</span><span>Missed</span><span style={{ textAlign: "right" }}>Points</span>
        </div>
        <div>
          {state.members.map((m) => (
            <div className="lrow" key={m.id} style={{ gridTemplateColumns: "1.6fr .8fr .7fr .7fr .8fr" }}>
              <span className="who"><Avatar name={m.name} color={m.color} size={28} /><span>{m.name}</span></span>
              <span>{m.tier}</span>
              <span>{m.returns}</span>
              <span>{m.missed}</span>
              <span className="pts pos" style={{ textAlign: "right" }}>{m.pts}</span>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
