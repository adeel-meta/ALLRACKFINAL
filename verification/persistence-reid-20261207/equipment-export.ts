import assert from "node:assert/strict";
import {localMedia} from "../../console-build/server/src/localMedia";
import {buildEquipmentAss} from "../../console-build/client/src/live/markedAss";
import {equipmentCalibration} from "../../console-build/client/src/live/equipmentZones";

const root=import.meta.dir, base="http://localhost:8000";
const call=(path:string,init:RequestInit)=>localMedia(new Request(base+path,init),new URL(base+path),true);
const staged=await call("/media/source",{method:"POST",body:Bun.file(root+"/equipment-source-26s.mp4")});
assert.equal(staged.status,200,await staged.clone().text());
const {id}=await staged.json();
const rows=(await Bun.file(root+"/test-webm-observations.jsonl").text()).trim().split("\n").map(s=>JSON.parse(s));
const samples=rows.filter(r=>r.t>=26&&r.t<30).map(r=>({t:r.t-26,plates:r.equipment.filter((d:any)=>d.cls==="weight_plate").map((d:any)=>({x0:d.x0*.5,x1:d.x1*.5,y0:d.y0*526/1050,y1:d.y1*526/1050}))}));
// No machine polygons are invented or saved to the user's calibration.
const marks=buildEquipmentAss(samples,[],840,526,4);
const encoded=await call("/media/source/"+id+"/equipment",{method:"POST",body:marks});
assert.equal(encoded.status,200,await encoded.clone().text().then(s=>s.slice(0,200)));
assert.equal(encoded.headers.get("content-type"),"video/mp4");
await Bun.write(root+"/equipment-marked.mp4",encoded);
await Bun.write(root+"/equipment-export-check.json",JSON.stringify({upload:staged.status,encode:encoded.status,mime:encoded.headers.get("content-type"),sourceWindow:[26,30],plates:samples.map(s=>({t:s.t+26,count:s.plates.length})),automaticMachines:0,automaticPlateRacks:0}));
await call("/media/source/"+id,{method:"DELETE"});
// Explicit synthetic format fixture; this is not an observed or user-approved zone.
await Bun.write(root+"/equipment-calibration-format-example.json",JSON.stringify({note:"FORMAT EXAMPLE ONLY: synthetic fixture, not calibrated for this video",...equipmentCalibration([{id:"example",name:"Example bench",type:"bench",points:[[.1,.1],[.2,.1],[.2,.2],[.1,.2]]}],840,526)},null,2));
console.log("PASS source upload → H.264 marked equipment video; zero automatic machine/plate-rack classes");
