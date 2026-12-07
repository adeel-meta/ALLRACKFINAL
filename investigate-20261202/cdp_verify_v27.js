#!/usr/bin/env node
/* Verify v27: (B) smooth preview rate over 80s of a run, (A) marked-video
 * download mid-run with toast hook, watching ~/Downloads for the file.
 * Usage: node /tmp/cdp_verify_v27.js (CDP :9222, console :8130)
 */
const CDP_HTTP = "http://127.0.0.1:9222";
const CONSOLE_URL = "http://127.0.0.1:8130/";
const VIDEO_PATH = "/home/waisf/Videos/Screencasts/test.webm";
const DL = "/home/waisf/Downloads/allrack-marked.webm";
const fs = require("fs");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const dlBefore = fs.existsSync(DL) ? { size: fs.statSync(DL).size, mtime: fs.statSync(DL).mtimeMs } : null;
console.log("download baseline: " + JSON.stringify(dlBefore));

async function getWsUrl() {
  for (let i = 0; i < 30; i++) {
    try {
      const res = await fetch(`${CDP_HTTP}/json/version`);
      const j = await res.json();
      if (j.webSocketDebuggerUrl) return j.webSocketDebuggerUrl;
    } catch (e) {}
    await sleep(500);
  }
  throw new Error("CDP not reachable");
}
function connect(wsUrl) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    ws.onopen = () => resolve(ws);
    ws.onerror = () => reject(new Error("ws error"));
  });
}
let msgId = 0;
const pending = new Map();
let ws;
function send(method, params) {
  return new Promise((resolve, reject) => {
    const id = ++msgId;
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params: params || {} }));
  });
}
function handleMessage(ev) {
  const m = JSON.parse(ev.data);
  if (m.id && pending.has(m.id)) {
    const { resolve, reject } = pending.get(m.id);
    pending.delete(m.id);
    if (m.error) reject(new Error(m.error.message));
    else resolve(m.result);
  }
  if (m.method === "Page.javascriptDialogOpening") send("Page.handleJavaScriptDialog", { accept: true }).catch(() => {});
  if (m.method === "Runtime.exceptionThrown") console.log("[PAGE EXCEPTION] " + JSON.stringify(m.params.exceptionDetails).slice(0, 400));
}
async function evalJs(expression) {
  const r = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error("JS error: " + JSON.stringify(r.exceptionDetails).slice(0, 300));
  return r.result && r.result.value;
}
const log = (s) => console.log(`[${new Date().toISOString().slice(11, 19)}] ${s}`);

async function main() {
  const wsUrl = await getWsUrl();
  ws = await connect(wsUrl);
  ws.onmessage = handleMessage;
  const t = await (await fetch(`${CDP_HTTP}/json/new?about:blank`, { method: "PUT" })).json();
  const targetWs = await connect(t.webSocketDebuggerUrl);
  ws.close();
  ws = targetWs;
  ws.onmessage = handleMessage;
  await send("Page.enable");
  await send("Runtime.enable");
  await send("Page.navigate", { url: CONSOLE_URL });
  await sleep(5000);
  const needsLogin = await evalJs("!!document.querySelector('input[type=password]')");
  if (needsLogin) {
    await evalJs(`(() => {
      const setVal = (el, v) => {
        const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
        setter.call(el, v);
        el.dispatchEvent(new Event('input', { bubbles: true }));
      };
      const em = document.querySelector('input[type=email]');
      const pw = document.querySelector('input[type=password]');
      if (em) setVal(em, 'adeel@allrack.io');
      if (pw) setVal(pw, 'test1234');
      const btns=[...document.querySelectorAll('button')];
      const sub=btns.find(b=>/sign in|log in/i.test(b.textContent)) || document.querySelector('button[type=submit]');
      if (sub) sub.click();
      return true;
    })()`);
    await sleep(4000);
  }
  await evalJs(`(() => { const els=[...document.querySelectorAll('a,button,[role=button]')]; const e=els.find(x=>x.textContent.trim()==='Evaluation'); if(e){e.click(); return true;} return false; })()`);
  await sleep(4000);
  log("enhance v: " + (await evalJs("([...document.scripts].map(s=>s.src).find(u=>/evaluation-enhance/.test(u))||'?')")));
  await send("DOM.enable");
  const doc = await send("DOM.getDocument", { depth: -1 });
  const allInputs = await send("DOM.querySelectorAll", { nodeId: doc.root.nodeId, selector: "input[type=file]" });
  const nodeIds = (allInputs.nodeIds || []);
  const vidIdx = await evalJs(`(() => {
    const list = [...document.querySelectorAll('input[type=file]')];
    let idx = list.findIndex(inp => (inp.getAttribute('accept') || '').includes('video'));
    if (idx < 0) idx = list.length - 1;
    return idx;
  })()`);
  await send("DOM.setFileInputFiles", { files: [VIDEO_PATH], nodeId: nodeIds[vidIdx] });
  await evalJs(`(() => { const list=[...document.querySelectorAll('input[type=file]')]; const inp=list[${vidIdx}]; if (inp) inp.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
  await sleep(6000);
  // wait for Run enabled
  for (let i = 0; i < 24; i++) {
    const ok = await evalJs(`(() => { const b=[...document.querySelectorAll('button')].find(x=>/Run Live Inference/.test(x.textContent)); return b ? !b.disabled : false; })()`);
    if (ok) break;
    await sleep(5000);
  }
  log("models ready, starting run");
  await evalJs(`(() => {
    window.__toastLog = [];
    window.addEventListener('allrack-toast', (e) => window.__toastLog.push(e.detail));
    const b=[...document.querySelectorAll('button')].find(x=>/Run Live Inference/.test(x.textContent));
    if (b) b.click();
    return true;
  })()`);
  await sleep(3000);
  log("--- B: smooth preview rate (every 10s, 80s) ---");
  const samples = [];
  for (let i = 0; i < 8; i++) {
    const s = await evalJs(`(() => {
      const d = typeof window.__allrackSmoothDebug === 'function' ? window.__allrackSmoothDebug() : {};
      const txt = document.body.textContent || '';
      const pill = (document.querySelector('.allrack-buffer-pill') || {}).textContent || '';
      return JSON.stringify({ smooth: d.paused===undefined?null:{paused:d.paused, t:+d.currentTime.toFixed(2), rate:+d.playbackRate.toFixed(2)}, disp: d.displayVideo?+d.displayVideo.t.toFixed(1):null, ov: d.overlayBuffer, ovLast: d.overlayLastT, pill: pill.slice(0,120), running: d.running });
    })()`);
    log(`t+${(i + 1) * 10}s ${s}`);
    try { const o = JSON.parse(s); if (o.smooth) samples.push(o.smooth.t); } catch (_) {}
    await sleep(10000);
  }
  if (samples.length > 1) {
    const rate = (samples[samples.length - 1] - samples[0]) / ((samples.length - 1) * 10);
    log(`B RESULT smoothVideo: ${samples[0].toFixed(1)} -> ${samples[samples.length - 1].toFixed(1)} over ${(samples.length - 1) * 10}s = ${rate.toFixed(2)}x`);
  }
  log("--- A: click Download marked video (mid-run) ---");
  const clicked = await evalJs(`(() => { const b = document.querySelector('.allrack-download-marked'); if (!b) return 'no btn'; b.click(); return 'clicked'; })()`);
  log("click: " + clicked);
  let done = false;
  for (let i = 0; i < 72; i++) {
    await sleep(10000);
    const s = await evalJs(`(() => {
      const b = document.querySelector('.allrack-download-marked');
      return JSON.stringify({ btn: b ? b.textContent : null, busy: b ? b.dataset.busy : null, toasts: window.__toastLog || [] });
    })()`);
    if (i % 3 === 0 || /Download marked video/.test(s)) log(`dl t+${(i + 1) * 10}s ${s}`);
    if (fs.existsSync(DL)) {
      const st = fs.statSync(DL);
      if (!dlBefore || st.mtimeMs > dlBefore.mtime || st.size !== dlBefore.size) {
        // wait for size to stabilize
        await sleep(3000);
        const st2 = fs.statSync(DL);
        if (st2.size === st.size) {
          log(`A RESULT new download: size=${st2.size} mtime=${new Date(st2.mtimeMs).toISOString()}`);
          done = true;
          break;
        }
      }
    }
    try {
      const o = JSON.parse(s);
      if (o.btn === "Download marked video" && o.busy === "0" && i > 2) { log("A RESULT button reset, no new file; toasts=" + JSON.stringify(o.toasts)); break; }
    } catch (_) {}
  }
  if (!done) log("A RESULT: no new download file appeared");
  log("--- done ---");
  process.exit(0);
}
main().catch((e) => { console.error("ERROR: " + e.message); process.exit(1); });
