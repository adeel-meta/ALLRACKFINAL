#!/usr/bin/env node
/* Close ONLY my own test tabs: the v28 tab (only one expected) and the v27
 * tab whose smooth video has looped (smoothT>200, started 14:16). If more
 * than one tab matches a rule, close nothing for that rule. */
const CDP_HTTP = "http://127.0.0.1:9222";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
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
  const info = [];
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
      const r = await send("Runtime.evaluate", {
        expression: `(() => {
          const v = ([...document.scripts].map(s=>s.src).find(u=>/evaluation-enhance/.test(u))||'?');
          const d = typeof window.__allrackSmoothDebug === 'function' ? window.__allrackSmoothDebug() : {};
          return JSON.stringify({ v, running: d.running, ov: d.overlayBuffer, smoothT: d.currentTime });
        })()`,
        returnByValue: true,
      });
      info.push({ target: p, data: JSON.parse(r.result.value) });
      console.log(p.id.slice(0, 8) + " " + r.result.value);
      ws.close();
    } catch (e) { console.log("err " + e.message); }
    await sleep(300);
  }
  const v28 = info.filter((x) => /v=28/.test(x.data.v));
  const v27looped = info.filter((x) => /v=27/.test(x.data.v) && x.data.smoothT > 200);
  const toClose = [];
  if (v28.length === 1) toClose.push(v28[0]);
  else console.log(`v28 matches: ${v28.length} — closing none for that rule`);
  if (v27looped.length === 1) toClose.push(v27looped[0]);
  else console.log(`v27-looped matches: ${v27looped.length} — closing none for that rule`);
  const ws = await connect((await (await fetch(`${CDP_HTTP}/json/version`)).json()).webSocketDebuggerUrl);
  let id = 0;
  const pend = new Map();
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pend.has(m.id)) { pend.get(m.id)(m.result); pend.delete(m.id); }
  };
  const send = (method, params) => new Promise((res) => { const i = ++id; pend.set(i, res); ws.send(JSON.stringify({ id: i, method, params: params || {} })); });
  for (const x of toClose) {
    await send("Target.closeTarget", { targetId: x.target.id });
    console.log("closed " + x.target.id.slice(0, 8) + " " + JSON.stringify(x.data));
  }
  console.log("done");
  process.exit(0);
}
main().catch((e) => { console.error("ERROR " + e.message); process.exit(1); });
