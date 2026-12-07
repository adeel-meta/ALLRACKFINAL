import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";

process.env.CONSOLE_DATA_DIR = await mkdtemp(join(tmpdir(), "allrack-single-contract-"));
process.env.ALLRACK_OPERATOR_EMAIL = "verify@local.invalid";
process.env.ALLRACK_OPERATOR_PASSWORD = "verification-only";
process.env.BACKEND_INTERNAL_URL = "http://127.0.0.1:8001";
let handle!: (request: Request) => Promise<Response>;
Bun.serve = ((options: { fetch: typeof handle }) => {
  handle = options.fetch;
  return { port:8000, requestIP:() => ({address:"127.0.0.1"}), timeout:()=>{} };
}) as typeof Bun.serve;
const originalFetch = globalThis.fetch;
let upstreamUpload = 0;
globalThis.fetch = (async (request, init) => {
  const url = new URL(String(request));
  if (url.origin !== "http://127.0.0.1:8001") return originalFetch(request,init);
  if (url.pathname.endsWith("/source")) upstreamUpload = (await new Response(init?.body).arrayBuffer()).byteLength;
  return Response.json({ ok: true });
}) as typeof fetch;
await import("../../console-export/server.js");
const base = "http://localhost:8000";
const credentials = JSON.stringify({email:process.env.ALLRACK_OPERATOR_EMAIL,password:process.env.ALLRACK_OPERATOR_PASSWORD});
const login = await handle(new Request(base+"/operator/session", {method:"POST",headers:{origin:base,"content-type":"application/json",
  "content-length":String(credentials.length)},body:credentials}));
assert.equal(login.status,200);
const headers = { origin:base,cookie:login.headers.get("set-cookie")!.split(";")[0]! };
const analysisSource = base+"/api/video-analysis/jobs/check/source";
assert.equal((await handle(new Request(analysisSource,{method:"PUT",body:"unauthenticated"}))).status,401);
assert.equal((await handle(new Request(analysisSource,{method:"PUT",headers:{...headers,origin:"http://another.local"},body:"wrong origin"}))).status,403);
const mp4 = Bun.file(import.meta.dir+"/test2-initial-event-0.mp4");
assert.equal((await handle(new Request(analysisSource,{method:"PUT",headers,body:mp4}))).status,200);
assert.equal(upstreamUpload,mp4.size);
async function action(name:string,args:unknown) {
  const response = await handle(new Request(base+"/actions",{method:"POST",headers:{...headers,"content-type":"application/json"},
    body:JSON.stringify({action:name,args})}));
  assert.equal(response.status,200,await response.clone().text());
  return (await response.json()).data;
}
const record = await action("pushLiveEvents",{videoName:"diagnostic",events:[{t:36,kind:"TAKE",trackId:22,identity:null,
  durationSec:null,points:0,slot:null,carryTime:36,clipStart:36,clipEnd:346,windows:[{start:36,end:46},{start:336,end:346}]}]});
const id = record.ids[0];
const saved = await handle(new Request(base+"/clips/"+id,{method:"POST",headers,body:mp4}));
assert.equal(saved.status,200,await saved.clone().text());
assert.equal((await saved.json()).clip,`${id}.mp4`);
const row = (await action("listEvents",{})).events.find((e:{id:string}) => e.id===id);
assert.equal(row.clip,`${id}.mp4`);
assert.equal(row.status,"pending");
assert.equal(row.pts,0);
const range = await handle(new Request(`${base}/clips/${id}.mp4`,{headers:{...headers,range:"bytes=0-15"}}));
assert.equal(range.status,206);
assert.equal(range.headers.get("content-type"),"video/mp4");
assert.equal((await range.arrayBuffer()).byteLength,16);
console.log("PASS authenticated upload forwarding, MP4 save, pending Event Log row and range playback in a temporary database");
