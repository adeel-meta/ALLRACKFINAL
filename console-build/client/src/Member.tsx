import { authenticatedFetch } from "@hatch/space-sdk/client";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "./api";
import { Avatar, memberHasPortraits, memberPhotoUrl, MEMBER_PORTRAIT_POSES, toast, type Member, type State } from "./shared";
import { MemberPortraitCapture, PORTRAIT_POSES, type Portraits } from "./MemberPortraitCapture";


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

async function checkPortraitService() {
  const response = await authenticatedFetch("/member-photos/health", { cache: "no-store", credentials: "same-origin" });
  const status = await response.json().catch(() => null);
  if (response.status === 401) throw new Error("Sign in to the operator console before saving portraits.");
  if (!response.ok || status?.ok !== true || status?.version !== 1) {
    throw new Error("This console server is out of date. Restart it with bash start-console.sh --restart, then refresh the page. Your existing member will remain available for portraits.");
  }
}

export function MemberPage({ state, go }: { state: State; go: (p: string) => void }) {
  const queryClient = useQueryClient();
  const [name, setName] = useState("");
  const [nameErr, setNameErr] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [since, setSince] = useState(() => new Date().toISOString().slice(0, 7));
  const [tier, setTier] = useState<"Standard" | "Premium" | "Student" | "Off-Peak">("Standard");
  const [zone, setZone] = useState<"Dumbbell Rack Area" | "Barbell & Plate Area" | "Leg Press & Cable Area">("Dumbbell Rack Area");
  const [face, setFace] = useState(true);
  const [track, setTrack] = useState(true);
  const [scoring, setScoring] = useState(true);
  const [led, setLed] = useState(true);
  const [portraits, setPortraits] = useState<Portraits | null>(null);
  const [portraitUrls, setPortraitUrls] = useState<string[]>([]);
  const portraitUrlsRef = useRef<string[]>([]);
  const [cameraOpen, setCameraOpen] = useState(false);
  const [photoErr, setPhotoErr] = useState("");
  const createdMemberIdRef = useRef<number | null>(null);
  const [captureTargetId, setCaptureTargetId] = useState<number | null>(null);
  const [pendingRepair, setPendingRepair] = useState<{ id: number; photos: Portraits } | null>(null);
  const [profileMember, setProfileMember] = useState<Member | null>(null);
  const [highlightMemberId, setHighlightMemberId] = useState<number | null>(null);
  const autoSubmitAfterCapture = useRef(false);

  useEffect(() => () => portraitUrlsRef.current.forEach(URL.revokeObjectURL), []);

  useEffect(() => {
    if (highlightMemberId === null) return;
    const member = state.members.find(m => m.id === highlightMemberId);
    if (!member) return;
    setProfileMember(member);
    if (member.photoFront && member.photoRight && member.photoLeft) setHighlightMemberId(null);
  }, [state.members, highlightMemberId]);

  const openPortraitCapture = () => {
    void checkPortraitService()
      .then(() => { setCaptureTargetId(null); setCameraOpen(true); })
      .catch(error => setPhotoErr(error instanceof Error ? error.message : "Portrait service unavailable."));
  };

  const createMemberRecord = async () => {
    if (createdMemberIdRef.current !== null) return createdMemberIdRef.current;
    const member = await api.addMember({
      name: name.trim(), tier, phone, email, memberSince: since, zone,
      faceEnrolled: false, trackAcross: track, scoringEnabled: scoring, showOnLed: led,
    });
    createdMemberIdRef.current = member.id;
    return member.id;
  };

  const savePortraits = async (memberId: number, photos: Portraits) => {
    const body = new FormData();
    for (const pose of PORTRAIT_POSES) body.append(pose, photos[pose], `${pose}.jpg`);
    const response = await authenticatedFetch(`/member-photos/${memberId}`, {
      method: "POST", body, credentials: "same-origin",
    });
    if (!response.ok) {
      const error = await response.json().catch(() => null);
      throw new Error(error?.error ?? `Could not save member portraits (HTTP ${response.status}).`);
    }
    if ((await response.json()).ok !== true) throw new Error("Portrait upload was not acknowledged.");
  };

  const repair = useMutation({
    mutationFn: async ({ id, photos }: { id: number; photos: Portraits }) => {
      await checkPortraitService();
      await savePortraits(id, photos);
      return id;
    },
    onSuccess: id => {
      setPendingRepair(null);
      void queryClient.invalidateQueries({ queryKey: ["state"] });
      toast(`Three portraits saved for member #${id}.`);
    },
    onError: error => toast(error instanceof Error ? error.message : "Could not save the portraits."),
  });

  const captureForMember = (id: number) => {
    if (pendingRepair?.id === id) { repair.mutate(pendingRepair); return; }
    void checkPortraitService().then(() => { setCaptureTargetId(id); setCameraOpen(true); })
      .catch(error => toast(error instanceof Error ? error.message : "Portrait service unavailable."));
  };

  const recognition = useMutation({
    mutationFn: (data: { id: number; enabled: boolean }) => api.setMemberRecognition(data),
    onSuccess: () => { void queryClient.invalidateQueries({ queryKey: ["state"] }); },
    onError: error => toast(error instanceof Error ? error.message : "Could not save recognition preference."),
  });

  const remove = useMutation({
    mutationFn: (id: number) => api.deleteMember({ id }),
    onSuccess: (_, id) => {
      if (profileMember?.id === id) setProfileMember(null);
      if (highlightMemberId === id) setHighlightMemberId(null);
      if (createdMemberIdRef.current === id) createdMemberIdRef.current = null;
      if (pendingRepair?.id === id) setPendingRepair(null);
      void queryClient.invalidateQueries({ queryKey: ["state"] });
      toast(`Member #${id} removed.`);
    },
    onError: error => toast(error instanceof Error ? error.message : "Could not remove the member."),
  });

  const receivePortraits = (captured: Portraits) => {
    setCameraOpen(false);
    if (captureTargetId !== null) {
      const request = { id: captureTargetId, photos: captured };
      setPendingRepair(request);
      setCaptureTargetId(null);
      repair.mutate(request);
      return;
    }
    portraitUrlsRef.current.forEach(URL.revokeObjectURL);
    const urls = PORTRAIT_POSES.map(pose => URL.createObjectURL(captured[pose]));
    portraitUrlsRef.current = urls;
    setPortraitUrls(urls);
    setPortraits(captured);
    setPhotoErr("");
    if (autoSubmitAfterCapture.current && name.trim()) {
      autoSubmitAfterCapture.current = false;
      add.mutate(captured);
    }
  };

  const add = useMutation({
    mutationFn: async (capturedPortraits?: Portraits) => {
      if (face) await checkPortraitService();
      const photos = capturedPortraits ?? portraits;
      let id = createdMemberIdRef.current;
      if (id === null) {
        const member = await api.addMember({
          name: name.trim(), tier, phone, email, memberSince: since, zone,
          faceEnrolled: false, trackAcross: track, scoringEnabled: scoring, showOnLed: led,
        });
        id = member.id;
        createdMemberIdRef.current = id;
      }
      if (face) {
        if (!photos) throw new Error("Capture all three portraits before saving.");
        await savePortraits(id, photos);
      }
      return { id, name: name.trim() };
    },
    onSuccess: (d) => {
      setHighlightMemberId(d.id);
      void queryClient.invalidateQueries({ queryKey: ["state"] });
      toast(`${d.name} added${face ? " with three saved portraits" : ""} — 0 points.`);
      createdMemberIdRef.current = null;
      portraitUrlsRef.current.forEach(URL.revokeObjectURL);
      portraitUrlsRef.current = [];
      setPortraitUrls([]);
      setPortraits(null);
      setName(""); setPhone(""); setEmail("");
    },
    onError: (e) => {
      const message = e instanceof Error ? e.message : "Could not add the member.";
      setPhotoErr(createdMemberIdRef.current ? `Member #${createdMemberIdRef.current} was created, but portraits are not saved. Retry: ${message}` : message);
      toast(message);
    },
  });

  const submit = (ev: FormEvent) => {
    ev.preventDefault();
    if (!name.trim()) {
      setNameErr("Enter the member's full name.");
      return;
    }
    setNameErr("");
    if (face && !portraits) {
      setPhotoErr("");
      autoSubmitAfterCapture.current = true;
      void createMemberRecord()
        .then(() => {
          toast("Member record created — capture front, right and left portraits.");
          openPortraitCapture();
        })
        .catch(error => {
          autoSubmitAfterCapture.current = false;
          const message = error instanceof Error ? error.message : "Could not create the member.";
          setPhotoErr(message);
          toast(message);
        });
      return;
    }
    setPhotoErr("");
    add.mutate(undefined);
  };

  const onFaceEnrollmentChange = (enabled: boolean) => {
    setFace(enabled);
    if (enabled && !portraits && !cameraOpen && captureTargetId === null) openPortraitCapture();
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
            <div className="card-head"><div><h3>Member portraits</h3><p className="sub">Guided photos for a clear member avatar</p></div></div>
            <div style={{ padding: "0 18px 18px" }}>
              <button type="button" className="drop portrait-start" onClick={openPortraitCapture}>
                {portraitUrls[0] ? <img src={portraitUrls[0]} alt="Front portrait avatar preview" />
                  : <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><rect x="3" y="5" width="18" height="15" rx="2" /><circle cx="12" cy="12" r="3.4" /><path d="M8.5 5 10 3h4l1.5 2" /></svg>}
                <b>{portraits ? "Retake guided portraits" : "Open camera · create avatar"}</b>
                <span>Front → right → left · automatic capture when clear and steady</span>
              </button>
              {portraitUrls.length === 3 && <div className="portrait-preview" aria-label="Captured member portraits">
                {portraitUrls.map((url, index) => <img src={url} key={url} alt={`${PORTRAIT_POSES[index]} pose`} />)}
              </div>}
              {photoErr && <p className="err" role="alert" style={{ color: "var(--red)", fontSize: 12, marginTop: 8 }}>{photoErr}</p>}
              <Switch label="Face enrollment" sub="Stores three reference portraits for member suggestions. An operator reviews each suggested assignment." checked={face} onChange={onFaceEnrollmentChange} />
              <Switch label="Recognize across visits" sub="Uses enrolled portraits to suggest the same member when a new track starts" checked={track} onChange={setTrack} />
            </div>
          </div>

          <div className="card">
            <div className="card-head"><div><h3>Personal Details</h3><p className="sub">Member identity &amp; contact</p></div></div>
            <div style={{ padding: "0 18px 18px", display: "grid", gap: 13 }}>
              <div className="field">
                <label htmlFor="mName">Full name</label>
                <input id="mName" placeholder="Member's full name"
                  value={name} onChange={(e) => setName(e.target.value)} />
                {nameErr && <p className="err">{nameErr}</p>}
              </div>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
                <div className="field">
                  <label htmlFor="mPhone">Phone</label>
                  <input id="mPhone" placeholder="03xx-xxxxxxx"
                    value={phone} onChange={(e) => setPhone(e.target.value)} />
                </div>
                <div className="field">
                  <label htmlFor="mSince">Member since</label>
                  <input id="mSince" type="month" value={since} onChange={(e) => setSince(e.target.value)} />
                </div>
              </div>
              <div className="field">
                <label htmlFor="mEmail">Email</label>
                <input id="mEmail" type="email" placeholder="member@example.com"
                  value={email} onChange={(e) => setEmail(e.target.value)} />
              </div>
            </div>
          </div>

          <div className="card">
            <div className="card-head"><div><h3>Account Rules</h3><p className="sub">How this member is scored</p></div></div>
            <div style={{ padding: "0 18px 18px" }}>
              <Switch label="Scoring enabled" sub="+1 verified return · −1 verified missed re-rack" checked={scoring} onChange={setScoring} />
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
          <span>The member starts at 0 points. A name is attached to an event only after operator verification.</span>
          <span style={{ display: "flex", gap: 9 }}>
            <button type="button" className="btn ghost" onClick={() => go("dashboard")}>Cancel</button>
            <button type="submit" className="btn" disabled={add.isPending || repair.isPending}>+ Add Member</button>
          </span>
        </div>
      </form>

      <div className="card" style={{ marginTop: 14 }}>
        <div className="card-head">
          <div><h3>Enrolled Members</h3><p className="sub">Currently scored by the pipeline</p></div>
          <span className="chip gray">{state.members.length} members</span>
        </div>
        <div className="rows-head" style={{ gridTemplateColumns: "1.4fr .8fr .9fr .7fr .7fr .7fr .55fr" }}>
          <span>Member</span><span>Tier</span><span>Portraits</span><span>Returns</span><span>Missed</span><span style={{ textAlign: "right" }}>Points</span><span />
        </div>
        <div>
          {state.members.map((m) => (
            <div key={m.id}>
            <div className="lrow" style={{ gridTemplateColumns: "1.4fr .8fr .9fr .7fr .7fr .7fr .55fr" }}>
              <button type="button" className="who" style={{ border: "none", background: "transparent", padding: 0, cursor: "pointer", textAlign: "left" }}
                onClick={() => setProfileMember((current) => (current?.id === m.id ? null : m))}>
                <Avatar name={m.name} color={m.color} size={36} src={memberPhotoUrl(m)} />
                <span>{m.name} <small className="micro">#{m.id}</small></span>
              </button>
              <span>{m.tier}</span>
              <span>{m.photoFront && m.photoRight && m.photoLeft ? <span className="chip green">3 saved</span>
                : <button type="button" className="btn ghost sm" disabled={repair.isPending} onClick={() => captureForMember(m.id)}>
                  {pendingRepair?.id === m.id ? "Retry photos" : "Add portraits"}</button>}</span>
              <span>{m.returns}</span>
              <span>{m.missed}</span>
              <span className="pts pos" style={{ textAlign: "right" }}>{m.pts}</span>
              <span style={{ textAlign: "right" }}>
                <button
                  type="button"
                  className="btn ghost sm"
                  disabled={remove.isPending || add.isPending}
                  onClick={() => {
                    if (!window.confirm(`Remove ${m.name} (#${m.id})? They will disappear from scoring and the LED board. Past events keep the name but no longer link to this profile.`)) return;
                    remove.mutate(m.id);
                  }}
                >
                  Delete
                </button>
              </span>
            </div>
            {profileMember?.id === m.id && (
              <div style={{ padding: "12px 18px 16px", borderBottom: "1px solid var(--line)", display: "grid", gap: 12 }}>
                <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
                  <Avatar name={m.name} color={m.color} size={72} src={memberPhotoUrl(m)} />
                  <div>
                    <b style={{ fontSize: 15 }}>{m.name}</b>
                    <p className="sub" style={{ margin: "4px 0 0" }}>{m.tier} · {m.zone} · {m.returns} returns · {m.missed} missed</p>
                  </div>
                </div>
                {memberHasPortraits(m) ? (
                  <div className="portrait-preview" aria-label={`Portraits for ${m.name}`}>
                    {MEMBER_PORTRAIT_POSES.map((pose) => {
                      const url = memberPhotoUrl(m, pose);
                      return url ? <img key={pose} src={url} alt={`${m.name} ${pose}`} /> : null;
                    })}
                  </div>
                ) : (
                  <p className="sub">No portraits saved yet — use Add portraits.</p>
                )}
                <Switch label="Recognize across visits" sub="Allow portrait-based suggestions for this member" checked={m.trackAcross}
                  onChange={enabled => { if (!recognition.isPending) recognition.mutate({ id: m.id, enabled }); }} />
                {!!(m.photoFront && m.photoRight && m.photoLeft) && (
                  <div><button type="button" className="btn ghost sm" disabled={repair.isPending}
                    onClick={() => captureForMember(m.id)}>Retake portraits</button></div>
                )}
              </div>
            )}
            </div>
          ))}
        </div>
      </div>
      {cameraOpen && (
        <MemberPortraitCapture
          onComplete={receivePortraits}
          onClose={() => {
            setCameraOpen(false);
            setCaptureTargetId(null);
            if (autoSubmitAfterCapture.current) {
              autoSubmitAfterCapture.current = false;
              if (createdMemberIdRef.current !== null) {
                setPhotoErr(`Member #${createdMemberIdRef.current} was created — finish the three portraits or tap Add Member again to reopen the camera.`);
              }
            }
          }}
        />
      )}
    </section>
  );
}
