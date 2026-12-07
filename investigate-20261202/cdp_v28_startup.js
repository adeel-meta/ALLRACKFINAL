#!/usr/bin/env node
/* v28 startup probe: fresh tab, run test.webm, poll smooth debug (with the new
 * v28 fields) every 5s for 90s to see the startup hold + render-loop health.
 * Usage: node /tmp/cdp_v28_startup.js (CDP :9222, console :8130)
 */
const CDP_HTTP = "http://127.0.0.1:9222";
const CONSOLE_URL = "http://127.0.0.1:8130/";
const VIDEO_PATH = "/home/waisf/Videos/Screencasts/test.webm";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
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
  if (m.method === "Runtime.exceptionThrown") {
    console.log("[PAGE EXCEPTION] " + JSON.stringify(m.params.exceptionDetails).slice(0, 300));
  }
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
  for (let i = 0; i < 24; i++) {
    const ok = await evalJs(`(() => { const b=[...document.querySelectorAll('button')].find(x=>/Run Live Inference/.test(x.textContent)); return b ? !b.disabled : false; })()`);
    if (ok) break;
    await sleep(5000);
  }
  log("starting run");
  await evalJs(`(() => { const b=[...document.querySelectorAll('button')].find(x=>/Run Live Inference/.test(x.textContent)); if (b) b.click(); return true; })()`);
  await sleep(2000);
  log("--- polling every 5s for 90s ---");
  let prevTicks = null;
  let prevT = null;
  for (let i = 0; i < 18; i++) {
    const s = await evalJs(`(() => {
      const d = typeof window.__allrackSmoothDebug === 'function' ? window.__allrackSmoothDebug() : {};
      const pill = (document.querySelector('.allrack-buffer-pill') || {}).textContent || '';
      return JSON.stringify({ runAge: d.runAgeSec, smoothT: d.currentTime===undefined?null:+d.currentTime.toFixed(2), paused: d.paused, rate: d.playbackRate, ov: d.overlayBuffer, ovLast: d.overlayLastT, evActive: d.overlayEventsActive, evAgo: d.overlayEventSeenMsAgo, ticks: d.tickCount, tickAgoMs: d.lastTickMsAgo, paintErr: d.paintErrors, userPaused: d.userPaused, disp: d.displayVideo?+d.displayVideo.t.toFixed(1):null, pill: pill.slice(0,90) });
    })()`);
    let extra = "";
    try {
      const o = JSON.parse(s);
      if (prevTicks !== null && o.ticks !== null) extra = ` | ticks+${o.ticks - prevTicks}/5s`;
      prevTicks = o.ticks;
      if (o.smoothT !== null && prevT !== null) extra += ` | video+${(o.smoothT - prevT).toFixed(1)}s/5s`;
      prevT = o.smoothT;
    } catch (_) {}
    log(`t+${(i + 1) * 5}s ${s}${extra}`);
    await sleep(5000);
  }
  log("--- done (run left going in its tab) ---");
  process.exit(0);
}
main().catch((e) => { console.error("ERROR: " + e.message); process.exit(1); });
