#!/usr/bin/env node
/* Check the smooth overlay canvas on the v28 run tab: non-transparent pixels
 * (i.e. boxes actually painted) + live overlay canvas pixels. */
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
          const d = typeof window.__allrackSmoothDebug === 'function' ? window.__allrackSmoothDebug() : {};
          const count = (cv) => {
            if (!cv || !cv.width) return null;
            try {
              const ctx = cv.getContext('2d');
              const img = ctx.getImageData(0, 0, cv.width, cv.height).data;
              let n = 0;
              for (let i = 3; i < img.length; i += 4) if (img[i] > 10) n++;
              return { w: cv.width, h: cv.height, paintedPx: n };
            } catch (e) { return { error: String(e) }; }
          };
          const smooth = document.querySelector('canvas.allrack-smooth-canvas');
          const live = document.querySelector('canvas.live-overlay');
          return JSON.stringify({ running: d.running, ov: d.overlayBuffer, smoothT: d.currentTime, paintErr: d.paintErrors, smoothCanvas: count(smooth), liveOverlay: count(live) });
        })()`,
        returnByValue: true,
      });
      console.log(JSON.stringify(r.result && r.result.value));
      ws.close();
    } catch (e) { console.log("err " + e.message); }
    await sleep(300);
  }
  process.exit(0);
}
main().catch((e) => { console.error("ERROR " + e.message); process.exit(1); });
