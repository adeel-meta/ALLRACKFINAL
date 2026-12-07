import { runBrowserPipeline, DEFAULT_PARAMS } from "../../console-build/client/tests/fixtures/retired-lab/pipeline";
import { runBrowserPipeline as before } from "./baseline-live/pipeline";

for (const name of ["test-webm","test2"]) {
 const file = Bun.file(import.meta.dir+"/"+name+"-observations.jsonl");
 const rows = (await file.text()).trim().split("\n").map(line=>JSON.parse(line));
 const input = rows.map(row=>({t:row.t,dumbbells:row.equipment.filter((d:any)=>d.cls==="dumbbell"),
   barbellDets:row.equipment.filter((d:any)=>d.cls==="barbell"), persons:row.persons,
   plates:row.equipment.filter((d:any)=>d.cls==="weight_plate").length,barbells:0}));
 const emb = rows.map(row=>row.embeddings.map((vector:number[]|null)=>vector?Float32Array.from(vector):null));
 const params={...DEFAULT_PARAMS,sampleFps:.5};
 for (const [version,run] of [["before",before],["after",runBrowserPipeline]] as const) {
  const result=run(input,emb,rows[0].width,rows[0].height,params);
  await Bun.write(import.meta.dir+"/"+name+"-"+version+".json",JSON.stringify(result));
  const range=(values:(number|undefined)[])=>{const v=values.filter((n):n is number=>n!==undefined);return [Math.min(...v),Math.max(...v)]};
  console.log(name,version,JSON.stringify({samples:input.length,rawSlotChanges:result.rawTransitions,
    detector:range(result.frames.map(f=>f.rackDetected)),counted:range(result.frames.map(f=>f.rackCounted)),
    persistent:range(result.frames.map(f=>f.rackPersistentCount)),
    slotRange:range(result.frames.map(f=>f.slotsOccupied)),tracks:result.tracks.length,groups:result.identities.length,
    unresolved:result.tracks.filter(t=>!result.trackIdentity[t.trackId]).length,
    events:result.events.map(e=>[e.kind,e.t,e.trackId,e.points])}));
 }
}
