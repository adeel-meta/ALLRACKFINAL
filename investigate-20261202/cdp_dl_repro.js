#!/usr/bin/env node
/* Repro the marked-video download on the finished run tab (tab with most overlays):
 * attach, install toast/error hooks, click Download, poll button text + toasts
 * every 5s, watch ~/Downloads for a new allrack-marked.webm. */
const CDP_HTTP = "http://127.0.0.1:9222";
const fs = require("fs");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const DL = "/home/waisf/Downloads/allrack-marked.webm";
const before = fs.existsSync(DL) ? fs.statSync(DL).mtimeMs : 0;

function connect(wsUrl) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    ws.onopen = () => resolve(ws);
    ws.onerror = () => reject(new Error("ws error"));
  });
}
async function main() {
  const list = await (await fetch(`${CDP_HTTP}/json/list`)).json();
  const pages = list.filter((t) => t.type === "page" && t.url.includes("8130"));
  // pick the tab with a finished/near-finished run: probe each for ov count
  let best = null;
  for (const p of pages) {
    try {
      const ws = await connect(p.webSocketDebuggerUrl);
      let id = 0;
      const pend = new Map();
      ws.onmessage = (ev) => {
        const m = JSON.parse(ev.data);
        if (m.id && pend.has(m.id)) { pend.get(m.id)(m.result); pend.delete(m.id); }
      };
      const send = (method, params) => new Promise((res) => { const i = ++id; pend.set(i, res); ws.send(JSON.stringify({ id: i, method, params: params || {} })); });
      await send("Runtime.enable");
      const r = await send("Runtime.evaluate", { expression: "JSON.stringify(typeof window.__allrackSmoothDebug==='function'?window.__allrackSmoothDebug():{})", returnByValue: true });
      const d = JSON.parse((r.result && r.result.value) || "{}");
      console.log(`tab ${p.url} running=${d.running} ov=${d.overlayBuffer} disp=${d.displayVideo ? d.displayVideo.t : null}`);
      if (d.overlayBuffer && (!best || d.overlayBuffer > best.ov)) best = { p, ov: d.overlayBuffer, running: d.running };
      ws.close();
    } catch (e) { console.log("probe err " + e.message); }
    await sleep(300);
  }
  if (!best) { console.log("no run tab found"); process.exit(1); }
  console.log(`using tab ov=${best.ov} running=${best.running}`);

  let msgId = 0;
  const pending = new Map();
  const ws = await connect(best.p.webSocketDebuggerUrl);
  const send = (method, params) => new Promise((resolve, reject) => {
    const i = ++msgId;
    pending.set(i, { resolve, reject });
    ws.send(JSON.stringify({ id: i, method, params: params || {} }));
  });
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) {
      const { resolve, reject } = pending.get(m.id);
      pending.delete(m.id);
      if (m.error) reject(new Error(m.error.message));
      else resolve(m.result);
    }
    if (m.method === "Runtime.exceptionThrown") {
      console.log("[PAGE EXCEPTION] " + JSON.stringify(m.params.exceptionDetails).slice(0, 500));
    }
    if (m.method === "Runtime.consoleAPICalled" && m.params.type === "error") {
      console.log("[CONSOLE.ERROR] " + JSON.stringify(m.params.args).slice(0, 300));
    }
  };
  await send("Runtime.enable");
  const evalJs = async (expression) => {
    const r = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) return "JSERR: " + JSON.stringify(r.exceptionDetails).slice(0, 200);
    return r.result && r.result.value;
  };
  await evalJs(`(() => {
    window.__toastLog = [];
    window.addEventListener('allrack-toast', (e) => window.__toastLog.push(e.detail));
    window.__errLog = [];
    window.addEventListener('error', (e) => window.__errLog.push(String(e.message)));
    return true;
  })()`);
  const st0 = await evalJs(`(() => {
    const d = window.__allrackSmoothDebug();
    const b = document.querySelector('.allrack-download-marked');
    return JSON.stringify({ running: d.running, ov: d.overlayBuffer, ovLast: d.overlayLastT, btn: b ? b.textContent : null });
  })()`);
  console.log("pre-click: " + st0);
  const clicked = await evalJs(`(() => { const b = document.querySelector('.allrack-download-marked'); if (!b) return 'no btn'; b.click(); return 'clicked'; })()`);
  console.log("click: " + clicked);
  for (let i = 0; i < 84; i++) {
    await sleep(5000);
    const s = await evalJs(`(() => {
      const b = document.querySelector('.allrack-download-marked');
      return JSON.stringify({ btn: b ? b.textContent : null, busy: b ? b.dataset.busy : null, toasts: window.__toastLog || [], errs: window.__errLog || [] });
    })()`);
    console.log(`t+${(i + 1) * 5}s ${s}`);
    if (fs.existsSync(DL) && fs.statSync(DL).mtimeMs > before) {
      console.log("NEW DOWNLOAD: " + JSON.stringify({ size: fs.statSync(DL).size, mtime: new Date(fs.statSync(DL).mtimeMs).toISOString() }));
      break;
    }
    try {
      const o = JSON.parse(s);
      if (o.btn === "Download marked video" && o.busy === "0" && i > 2) { console.log("button reset without new file"); break; }
    } catch (_) {}
  }
  console.log("--- done ---");
  process.exit(0);
}
main().catch((e) => { console.error("ERROR " + e.message); process.exit(1); });
