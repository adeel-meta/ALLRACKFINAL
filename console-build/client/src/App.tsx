import { useEffect, useRef, useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "./api";
import { Dashboard, History } from "./Dashboard";
import { Events } from "./Events";
import { MemberPage } from "./Member";
import { SettingsPage } from "./Settings";
import { Led, Roi } from "./RoiLed";
import { Evaluation } from "./Evaluation";
import { HttpError } from "@hatch/space-sdk/client";

const PAGES = [
  { id: "dashboard", label: "Dashboard", group: "Overview", icon: <path d="M3 12l9-8 9 8M5 10v10h5v-6h4v6h5V10" /> },
  { id: "history", label: "History", group: "Overview", icon: <><path d="M3 12a9 9 0 1 0 3-6.7" /><path d="M3 4v5h5" /><path d="M12 7v5l3 3" /></> },
  { id: "events", label: "Events", group: "Overview", icon: <path d="M13 2 4.5 13.5H11L9.5 22 19 10h-6.5L13 2z" /> },
  { id: "member", label: "Add Member", group: "Manage", icon: <><circle cx="10" cy="8" r="3.5" /><path d="M3.5 20c.8-3.2 3.4-5 6.5-5s5.7 1.8 6.5 5" /><path d="M18.5 5v6M15.5 8h6" /></> },
  { id: "settings", label: "Settings", group: "Manage", icon: <><circle cx="12" cy="12" r="3.2" /><path d="M19.4 15a1.7 1.7 0 0 0 .34 1.87l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06A1.7 1.7 0 0 0 15 19.4a1.7 1.7 0 0 0-1 1.55V21a2 2 0 1 1-4 0v-.09A1.7 1.7 0 0 0 9 19.4a1.7 1.7 0 0 0-1.87.34l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.7 1.7 0 0 0 4.6 15a1.7 1.7 0 0 0-1.55-1H3a2 2 0 1 1 0-4h.09A1.7 1.7 0 0 0 4.6 9a1.7 1.7 0 0 0-1.55-1H3a2 2 0 1 1 0-4h.09A1.7 1.7 0 0 0 4.6 9c.23.6.86 1 1.51 1H21a2 2 0 1 1 0 4h-.09a1.7 1.7 0 0 0-1.51 1z" /></> },
  { id: "roi", label: "ROI", group: "Manage", icon: <><path d="M3 3v18h18" /><path d="M8 16v-5M13 16V8M18 16v-8" /></> },
  { id: "led", label: "LED Display", group: "Displays & Testing", icon: <><path d="M8 21h8M12 17v4" /><rect x="3" y="4" width="18" height="13" rx="2" /><path d="m10 8 4.5 2.5L10 13V8z" fill="currentColor" stroke="none" /></> },
  { id: "evaluation", label: "Evaluation", group: "Displays & Testing", icon: <><path d="M9 3h6M10 3v6L4.8 18a2 2 0 0 0 1.8 3h10.8a2 2 0 0 0 1.8-3L14 9V3" /><path d="M7.5 15h9" /></> },
] as const;

type PageId = (typeof PAGES)[number]["id"];

function RackMark({ size = 19 }: { size?: number }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round">
      <path d="M4 20V9M20 20V9M4 14h16" />
      <circle cx="4" cy="6" r="2.4" fill="currentColor" stroke="none" />
      <circle cx="20" cy="6" r="2.4" fill="currentColor" stroke="none" />
      <circle cx="9.5" cy="6" r="1.7" fill="currentColor" stroke="none" />
      <circle cx="14.5" cy="6" r="1.7" fill="currentColor" stroke="none" />
    </svg>
  );
}

function Login({ onLogin }: { onLogin: () => void }) {
  const [email, setEmail] = useState("adeel@allrack.io");
  const [pass, setPass] = useState("");
  const [err, setErr] = useState("");
  const [signingIn, setSigningIn] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!email.trim() || !pass) {
      setErr("Enter your operator email and password.");
      return;
    }
    setSigningIn(true);
    setErr("");
    try {
      const response = await fetch("/operator/session", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password: pass }),
      });
      if (response.status === 405 || response.status === 404 || !response.headers.get("content-type")?.includes("application/json")) {
        throw new Error("This console server is out of date. Stop it, restart with start-console.sh, then refresh this page.");
      }
      const data = await response.json();
      if (!response.ok || !data.authenticated) throw new Error(data.error ?? "Could not sign in.");
      onLogin();
    } catch (error) {
      setErr(error instanceof Error ? error.message : "Could not sign in.");
    } finally {
      setSigningIn(false);
    }
  };
  return (
    <div className="login-wrap">
      <form className="card login-card" onSubmit={(e) => void submit(e)}>
        <div className="login-logo"><RackMark size={28} /></div>
        <h1>ALL RACK</h1>
        <p className="sub">Operator console — sign in to review compliance, scoring and the LED board.</p>
        <div style={{ display: "grid", gap: 13 }}>
          <div className="field">
            <label htmlFor="loginEmail">Operator email</label>
            <input id="loginEmail" type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} />
          </div>
          <div className="field">
            <label htmlFor="loginPass">Password</label>
            <input id="loginPass" type="password" autoComplete="current-password" value={pass} onChange={(e) => setPass(e.target.value)} />
            {err && <p className="err">{err}</p>}
          </div>
          <button className="btn" type="submit" disabled={signingIn} style={{ justifyContent: "center", padding: "11px 16px" }}>{signingIn ? "Signing in…" : "Sign In to Console"}</button>
          <p style={{ fontSize: 11.5, color: "var(--muted)", lineHeight: 1.55, textAlign: "center" }}>
            All console data is stored on the server and persists between visits.
          </p>
        </div>
      </form>
    </div>
  );
}

export function App() {
  const queryClient = useQueryClient();
  const [authed, setAuthed] = useState<boolean | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    const requireLogin = () => setAuthed(false);
    window.addEventListener("allrack-auth-required", requireLogin);
    void fetch("/operator/session", { signal: controller.signal, cache: "no-store" })
      .then(async response => setAuthed(response.ok && (await response.json()).authenticated === true))
      .catch(() => { if (!controller.signal.aborted) setAuthed(false); });
    return () => {
      controller.abort();
      window.removeEventListener("allrack-auth-required", requireLogin);
    };
  }, []);
  const [page, setPage] = useState<PageId>("dashboard");
  const [menuOpen, setMenuOpen] = useState(false);
  const [theme, setTheme] = useState<"light" | "dark">(() => {
    const t = localStorage.getItem("allrack-console-theme");
    return t === "light" || t === "dark" ? t : "dark";
  });
  const [toastMsg, setToastMsg] = useState("");
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const seedTried = useRef(false);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    document.documentElement.setAttribute("data-hatch-host-theme", theme === "light" ? "light" : "dark");
    document.documentElement.setAttribute("data-hatch-color-scheme", theme === "light" ? "light" : "dark");
    localStorage.setItem("allrack-console-theme", theme);
  }, [theme]);

  useEffect(() => {
    const onToast = (e: Event) => {
      setToastMsg((e as CustomEvent<string>).detail);
      if (toastTimer.current) clearTimeout(toastTimer.current);
      toastTimer.current = setTimeout(() => setToastMsg(""), 3400);
    };
    window.addEventListener("allrack-toast", onToast);
    return () => window.removeEventListener("allrack-toast", onToast);
  }, []);

  const state = useQuery({
    queryKey: ["state"],
    queryFn: () => api.getState({ compact: true }),
    enabled: authed === true,
    refetchInterval: 5000,
    refetchIntervalInBackground: false,
    retry: (count, error) => !(error instanceof HttpError && error.status === 401) && count < 2,
  });

  const seed = useMutation({
    mutationFn: async () => await api.seedConsole({}),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ["state"] }),
  });

  useEffect(() => {
    if (authed && state.data && !state.data.seeded && !seedTried.current) {
      seedTried.current = true;
      seed.mutate();
    }
  }, [authed, state.data, seed]);

  if (authed === null) return <p className="sub">Loading console…</p>;
  if (!authed) {
    return (
      <Login
        onLogin={() => {
          setAuthed(true);
          void queryClient.invalidateQueries();
        }}
      />
    );
  }

  const data = state.data;
  const pendingCount = data?.ledger.pending ?? 0;
  const groups = [...new Set(PAGES.map((p) => p.group))];
  const pageLabel = PAGES.find((p) => p.id === page)?.label ?? "Dashboard";
  const go = (p: string) => {
    setPage(p as PageId);
    setMenuOpen(false);
  };

  return (
    <div className="shell">
      {menuOpen && <button className="scrim" aria-label="Close menu" onClick={() => setMenuOpen(false)} />}
      <aside className={`sidebar ${menuOpen ? "open" : ""}`}>
        <div className="brand">
          <span className="mark"><RackMark /></span>
          <div><b>ALL RACK</b><span>OPERATOR CONSOLE</span></div>
        </div>
        <nav aria-label="Console pages">
          {groups.map((g) => (
            <div key={g}>
              <div className="nav-label">{g}</div>
              {PAGES.filter((p) => p.group === g).map((p) => (
                <button key={p.id} className={`nav-item ${page === p.id ? "on" : ""}`} onClick={() => go(p.id)}>
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">{p.icon}</svg>
                  {p.label}
                  {p.id === "events" && pendingCount > 0 && <span className="badge">{pendingCount}</span>}
                </button>
              ))}
            </div>
          ))}
        </nav>
        <div className="side-foot">
          <div className="side-user">
            <span className="avatar" style={{ background: "var(--blue)" }}>AU</span>
            <div><b>Adeel Umer</b><span>Console Admin</span></div>
          </div>
          <button className="signout" onClick={() => {
            void fetch("/operator/session", { method: "DELETE" }).catch(() => {});
            queryClient.clear();
            setAuthed(false);
          }}>
            Sign Out
          </button>
        </div>
      </aside>

      <div className="main">
        <div className="topbar">
          <button className="btn ghost sm menu-btn" aria-label="Open menu" onClick={() => setMenuOpen(true)}>
            <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round"><path d="M4 7h16M4 12h16M4 17h16" /></svg>
          </button>
          <span className="crumb">ALL RACK&nbsp; / &nbsp;<b>{pageLabel}</b></span>
          <span style={{ flex: 1 }} />
          <button
            type="button"
            className="btn ghost sm"
            aria-label={theme === "dark" ? "Switch to light theme" : "Switch to dark theme"}
            onClick={() => setTheme((t) => (t === "dark" ? "light" : "dark"))}
          >
            {theme === "dark" ? "Light" : "Dark"}
          </button>
          <span className="live-pill"><span className="live-dot" />CAM 04 · Dumbbell Rack · Live</span>
        </div>
        <div className="content">
          {state.isPending || (data && !data.seeded) ? (
            <p className="sub" style={{ padding: "30px 4px" }}>Loading console data…</p>
          ) : state.error || !data ? (
            <div style={{ padding: "30px 4px" }}>
              <p style={{ fontWeight: 700, marginBottom: 6 }}>Could not load the console data.</p>
              <p className="sub" style={{ marginBottom: 14 }}>{state.error instanceof Error ? state.error.message : "The server did not respond."}</p>
              <button className="btn" onClick={() => void state.refetch()}>Retry</button>
            </div>
          ) : (
            <>
              {page === "dashboard" && <Dashboard state={data} />}
              {page === "history" && <History state={data} />}
              {page === "events" && <Events state={data} />}
              {page === "member" && <MemberPage state={data} go={go} />}
              {page === "settings" && <SettingsPage state={data} />}
              {page === "roi" && <Roi />}
              {page === "led" && <Led state={data} />}
              <div className={page === "evaluation" ? "page-panel" : "page-panel page-hidden"} aria-hidden={page !== "evaluation"}>
                <Evaluation state={data} />
              </div>
            </>
          )}
        </div>
      </div>

      <div className={`toast ${toastMsg ? "show" : ""}`} role="status">{toastMsg}</div>
    </div>
  );
}
