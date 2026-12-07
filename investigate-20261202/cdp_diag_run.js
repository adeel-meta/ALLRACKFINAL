#!/usr/bin/env node
/* CDP diag run: models + preview rate + marked-video download, one pass.
 * - login -> Evaluation -> upload test.webm -> wait for models ready
 * - Run -> poll every 10s for 150s: smooth debug, display/capture video times,
 *   frontier/frame/slots, diag (model status + overlay-blob blank check)
 * - click "Download marked video" (Browser.setDownloadBehavior -> /tmp/allrack-dl),
 *   wait for the file, print size.
 * Usage: node /tmp/cdp_diag_run.js   (Chrome CDP on :9222, console :8130)
 */
const CDP_HTTP = "http://127.0.0.1:9222";
const CONSOLE_URL = "http://127.0.0.1:8130/";
const VIDEO_PATH = "/home/waisf/Videos/Screencasts/test.webm";
const DL_DIR = "/tmp/allrack-dl";
const fs = require("fs");
const { execSync } = require("child_process");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
fs.mkdirSync(DL_DIR, { recursive: true });
for (const f of fs.readdirSync(DL_DIR)) fs.unlinkSync(DL_DIR + "/" + f);

async function getWsUrl() {
  for (let i = 0; i < 30; i++) {
    try {
      const res = await fetch(`${CDP_HTTP}/json/version`);
      const j = await res.json();
      if (j.webSocketDebuggerUrl) return j.webSocketDebuggerUrl;
    } catch (e) {}
    await sleep(500);
  }
  throw new Error("CDP not reachable on :9222");
}
function connect(wsUrl) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    ws.onopen = () => resolve(ws);
    ws.onerror = (e) => reject(new Error("ws error: " + e.message));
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
  if (m.method === "Page.javascriptDialogOpening") {
    send("Page.handleJavaScriptDialog", { accept: true }).catch(() => {});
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
  try {
    await send("Browser.setDownloadBehavior", { behavior: "allow", downloadPath: DL_DIR });
    log("download behavior set -> " + DL_DIR);
  } catch (e) { log("setDownloadBehavior failed: " + e.message); }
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
    log("logged in: " + (await evalJs("!document.querySelector('input[type=password]')")));
  }

  await evalJs(`(() => { const els=[...document.querySelectorAll('a,button,[role=button]')]; const e=els.find(x=>x.textContent.trim()==='Evaluation'); if(e){e.click(); return true;} return false; })()`);
  await sleep(4000);
  log("on Evaluation: " + (await evalJs("document.body.textContent.includes('Test Video')")));
  log("enhance v: " + (await evalJs("([...document.scripts].map(s=>s.src).find(u=>/evaluation-enhance/.test(u))||'?')")));
  log("hook: " + (await evalJs("typeof window.__allrackSmoothDebug + '/' + typeof window.__allrackEvalDiag")));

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
  log("video input idx: " + vidIdx + " of " + nodeIds.length);
  await send("DOM.setFileInputFiles", { files: [VIDEO_PATH], nodeId: nodeIds[vidIdx] });
  await evalJs(`(() => { const list=[...document.querySelectorAll('input[type=file]')]; const inp=list[${vidIdx}]; if (inp) inp.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
  await sleep(6000);
  log("after upload: " + (await evalJs(`(() => {
    const v=[...document.querySelectorAll('video')].map(x=>({t:+x.currentTime.toFixed(1), dur:+(x.duration||0).toFixed(1), aria:x.getAttribute('aria-hidden')}));
    return JSON.stringify({videos:v});
  })()`)));

  // Wait for the rack model to become ready (Run button enabled).
  let ready = false;
  for (let i = 0; i < 24; i++) {
    const st = await evalJs(`(() => {
      const txt = document.body.textContent;
      const btns=[...document.querySelectorAll('button')];
      const run = btns.find(x=>/Run Live Inference/.test(x.textContent));
      return JSON.stringify({
        runEnabled: run ? !run.disabled : null,
        camReady: /Bundled model loaded automatically/.test(txt),
        personReady: /Bundled person model loaded automatically/.test(txt),
        reidReady: /Bundled ReID loaded automatically/.test(txt),
        camErr: /could not be loaded/.test(txt)
      });
    })()`);
    log(`model wait ${i * 5}s: ${st}`);
    const o = JSON.parse(st);
    if (o.runEnabled) { ready = true; break; }
    await sleep(5000);
  }
  log("models ready: " + ready);
  log("diag pre-run: " + (await evalJs("(async () => JSON.stringify(await window.__allrackEvalDiag()))()")));

  const runClicked = await evalJs(`(() => {
    const btns=[...document.querySelectorAll('button')];
    const b = btns.find(x=>/^\\s*(Run|Start run|Start)\\s*$/i.test(x.textContent)) || btns.find(x=>/Run Live Inference/i.test(x.textContent));
    if (b) { b.click(); return b.textContent.trim(); }
    return '';
  })()`);
  log("run button clicked: " + (runClicked || "(none)"));
  await sleep(3000);

  // Poll every 10s for 150s.
  log("--- polling run state (every 10s, 150s) ---");
  const samples = [];
  for (let i = 0; i < 15; i++) {
    const s = await evalJs(`(() => {
      const txt = document.body.textContent;
      const showing = (txt.match(/showing [0-9:]+/g) || ['?'])[0];
      const frame = (txt.match(/Frame [0-9]+\\/[0-9]+/g) || ['?'])[0];
      const slots = (txt.match(/slots [0-9]+\\/[0-9]+ occupied/g) || ['?'])[0];
      const d = typeof window.__allrackSmoothDebug === 'function' ? window.__allrackSmoothDebug() : {};
      return JSON.stringify({ showing, frame, slots, smooth: d.paused===undefined?null:{paused:d.paused, t:+d.currentTime.toFixed(2), rate:+d.playbackRate.toFixed(2), rs:d.readyState}, disp: d.displayVideo?+d.displayVideo.t.toFixed(2):null, cap: d.captureVideo?+d.captureVideo.t.toFixed(2):null, ov: d.overlayBuffer, ovLast: d.overlayLastT, smoothVis: d.smoothVisible, running: d.running });
    })()`);
    log(`t+${(i + 1) * 10}s ${s}`);
    try { samples.push(JSON.parse(s)); } catch (_) {}
    if (i === 7) {
      log("diag mid-run: " + (await evalJs("(async () => JSON.stringify(await window.__allrackEvalDiag()))()")));
    }
    await sleep(10000);
  }
  // Playback rates over the window.
  const sm = samples.map((x) => x.smooth && x.smooth.t).filter((v) => typeof v === "number");
  const dp = samples.map((x) => x.disp).filter((v) => typeof v === "number");
  if (sm.length > 1) log(`RATE smoothVideo: ${sm[0].toFixed(1)} -> ${sm[sm.length - 1].toFixed(1)} over ${(sm.length - 1) * 10}s = ${((sm[sm.length - 1] - sm[0]) / ((sm.length - 1) * 10)).toFixed(2)}x`);
  if (dp.length > 1) log(`RATE displayVideo: ${dp[0].toFixed(1)} -> ${dp[dp.length - 1].toFixed(1)} over ${(dp.length - 1) * 10}s = ${((dp[dp.length - 1] - dp[0]) / ((dp.length - 1) * 10)).toFixed(2)}x`);

  log("diag pre-download: " + (await evalJs("(async () => JSON.stringify(await window.__allrackEvalDiag()))()")));

  // Download marked video (run still going; overlayBuffer has ~2min of marks).
  const dl = await evalJs(`(() => {
    const b = document.querySelector('.allrack-download-marked');
    if (!b) return 'no download button';
    b.click();
    return 'clicked: ' + b.textContent;
  })()`);
  log("download: " + dl);
  // Wait for the file to appear and stabilize (recording replays whole video ~226s).
  let dlFile = null;
  for (let i = 0; i < 60; i++) {
    await sleep(10000);
    const files = fs.readdirSync(DL_DIR).filter((f) => !f.endsWith(".crdownload"));
    const partial = fs.readdirSync(DL_DIR).filter((f) => f.endsWith(".crdownload"));
    if (files.length) {
      const f = files[0];
      const sz1 = fs.statSync(DL_DIR + "/" + f).size;
      await sleep(3000);
      const sz2 = fs.statSync(DL_DIR + "/" + f).size;
      log(`download file ${f} size ${sz1} -> ${sz2} (partial: ${partial.join(",") || "none"})`);
      if (sz1 === sz2 && sz1 > 100000) { dlFile = f; break; }
    } else if (i % 6 === 0) {
      log(`waiting for download... ${i * 10}s (partial: ${partial.join(",") || "none"})`);
    }
  }
  log("downloaded file: " + (dlFile || "(NONE)"));
  if (dlFile) {
    try {
      const info = execSync(`ffprobe -v error -show_entries format=duration,size -show_entries stream=codec_name,width,height,r_frame_rate -of default=nw=1 "${DL_DIR}/${dlFile}"`, { encoding: "utf8" });
      log("downloaded probe:\n" + info);
    } catch (e) { log("ffprobe failed: " + e.message); }
  }
  log("--- done ---");
  process.exit(0);
}
main().catch((e) => { console.error("ERROR: " + e.message); process.exit(1); });
