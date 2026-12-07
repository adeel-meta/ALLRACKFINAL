#!/usr/bin/env node
/* Probe every console tab: download button state, toasts, run state, smooth debug. */
const CDP_HTTP = "http://127.0.0.1:9222";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function connect(wsUrl) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    ws.onopen = () => resolve(ws);
    ws.onerror = (e) => reject(new Error("ws error"));
  });
}
async function probeTab(target) {
  let msgId = 0;
  const pending = new Map();
  const ws = await connect(target.webSocketDebuggerUrl);
  const send = (method, params) => new Promise((resolve, reject) => {
    const id = ++msgId;
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params: params || {} }));
  });
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) {
      const { resolve, reject } = pending.get(m.id);
      pending.delete(m.id);
      if (m.error) reject(new Error(m.error.message));
      else resolve(m.result);
    }
  };
  await send("Runtime.enable");
  const evalJs = async (expression) => {
    const r = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) return "JSERR: " + JSON.stringify(r.exceptionDetails).slice(0, 200);
    return r.result && r.result.value;
  };
  const out = await evalJs(`(() => {
    const b = document.querySelector('.allrack-download-marked');
    const toasts = [...document.querySelectorAll('[class*=toast], [role=status]')].map(e => e.textContent).join(' | ').slice(0, 300);
    const d = typeof window.__allrackSmoothDebug === 'function' ? window.__allrackSmoothDebug() : {};
    const txt = document.body.textContent || '';
    const m = txt.match(/Frame [0-9]+ \\/ [0-9]+/);
    return JSON.stringify({
      dlBtn: b ? { text: b.textContent, busy: b.dataset.busy, disabled: b.disabled } : null,
      toasts: toasts || null,
      running: d.running, ov: d.overlayBuffer, ovLast: d.overlayLastT,
      smooth: d.paused === undefined ? null : { paused: d.paused, t: +d.currentTime.toFixed(1), rate: d.playbackRate },
      disp: d.displayVideo ? +d.displayVideo.t.toFixed(1) : null,
      frame: m ? m[0] : null,
      hasVideo: !!document.querySelector('.live-stage video')
    });
  })()`);
  ws.close();
  return out;
}
async function main() {
  const list = await (await fetch(`${CDP_HTTP}/json/list`)).json();
  const pages = list.filter((t) => t.type === "page" && t.url.includes("8130"));
  console.log("console tabs: " + pages.length);
  for (let i = 0; i < pages.length; i++) {
    try {
      console.log(`--- tab ${i} ${pages[i].url} ---`);
      console.log(await probeTab(pages[i]));
    } catch (e) {
      console.log(`--- tab ${i} ERROR ${e.message}`);
    }
    await sleep(500);
  }
  process.exit(0);
}
main().catch((e) => { console.error("ERROR " + e.message); process.exit(1); });
