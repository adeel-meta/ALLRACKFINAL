import { scaleSlotBoxes } from "./physicalSlots";
import { NATIVE_H, NATIVE_W, pointInPolygon, trackColor, type LabZones, type PipelineOutput } from "./pipeline";

const ASS_HEADER = (width: number, height: number) => {
  const size = Math.round(width / 72);
  return [
    "[Script Info]", "ScriptType: v4.00+", "WrapStyle: 2", "ScaledBorderAndShadow: yes",
    'PlayResX: '+width, 'PlayResY: '+height, "",
    "[V4+ Styles]",
    "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding",
    'Style: Mark,DejaVu Sans,'+size+',&H00FFFFFF,&H00000000,&H00101820,&H00000000,-1,0,0,0,100,100,0,0,1,2,0,7,0,0,0,1',
    "", "[Events]", "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text",
  ];
};

function stamp(seconds: number) {
  const ticks = Math.round(seconds * 100);
  return Math.floor(ticks / 360000) + ":" + String(Math.floor(ticks / 6000) % 60).padStart(2, "0")
    + ":" + String(Math.floor(ticks / 100) % 60).padStart(2, "0")
    + "." + String(ticks % 100).padStart(2, "0");
}

function color(hex: string) {
  const rgb = hex.match(/^#(..)(..)(..)$/);
  return rgb ? rgb[3]! + rgb[2]! + rgb[1]! : "FFFFFF";
}

function polygon(points: Array<[number, number]>, hex: string, width: number, height: number) {
  if (points.length < 3) return "";
  const positions = points.map(([x, y]) => Math.round(x) + " " + Math.round(y));
  return "{\\an7\\pos(0,0)\\clip(0,0," + width + "," + height
    + ")\\p1\\1a&HFF&\\3c&H" + color(hex) + "&\\bord2}m " + positions[0]
    + " l " + positions.slice(1).join(" ") + " " + positions[0] + "{\\p0}";
}

function zoneFill(points: Array<[number, number]>, hex: string, width: number, height: number, opacity: number) {
  if (points.length < 3) return "";
  const positions = points.map(([x, y]) => Math.round(x) + " " + Math.round(y));
  const alpha = Math.round((1 - opacity) * 255).toString(16).padStart(2, "0").toUpperCase();
  return "{\\an7\\pos(0,0)\\clip(0,0," + width + "," + height
    + ")\\p1\\1c&H" + color(hex) + "&\\1a&H" + alpha + "&\\bord0}m " + positions[0]
    + " l " + positions.slice(1).join(" ") + " " + positions[0] + "{\\p0}";
}

function label(text: string, x: number, y: number, hex = "#ffffff") {
  const safe = text.replace(/[{}\\\r\n]/g, " ");
  return "{\\an7\\pos(" + Math.round(x) + "," + Math.round(y) + ")\\1c&H" + color(hex) + "&}" + safe;
}

const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;

export function buildMarkedAss(output: PipelineOutput, zones: LabZones, width: number, height: number,
  duration: number, sampleFps: number,
  display: { showBoxes: boolean; showZones: boolean; steadyBoxes: boolean } = {
    showBoxes: true, showZones: true, steadyBoxes: true,
  }) {
  const lines = ASS_HEADER(width, height);
  const add = (layer: number, from: number, to: number, text: string) => {
    if (text && to - from > 0.01) lines.push("Dialogue: " + layer + "," + stamp(from) + "," + stamp(to) + ",Mark,,0,0,0,," + text);
  };
  const scale = (points: Array<[number, number]>): Array<[number, number]> =>
    points.map(([x, y]) => [x * width / NATIVE_W, y * height / NATIVE_H]);
  const drawBox = ([x, y, x1, y1]: [number, number, number, number], hex: string) =>
    polygon([[x,y], [x1,y], [x1,y1], [x,y1]], hex, width, height);
  const rackMain = scale(zones.rackMain), rackCenter = scale(zones.rackCenter);
  if (display.showZones) {
    add(0, 0, duration, zoneFill(rackMain, "#f5a300", width, height, .10));
    add(0, 0, duration, zoneFill(rackCenter, "#f5a300", width, height, .10));
    add(0, 0, duration, zoneFill(scale(zones.mirror), "#e5484d", width, height, .12));
    add(0, 0, duration, polygon(rackMain, "#f5a300", width, height));
    add(0, 0, duration, polygon(rackCenter, "#f5a300", width, height));
    add(0, 0, duration, polygon(scale(zones.mirror), "#e5484d", width, height));
    const first = (points: Array<[number, number]>, title: string, hex: string) => {
      if (points[0]) add(1, 0, duration, label(title, points[0][0] + 8, Math.max(18, points[0][1] - 8), hex));
    };
    first(rackMain, "RACK · MAIN", "#f5a300");
    first(rackCenter, "RACK · CENTRE", "#f5a300");
    first(scale(zones.mirror), "MIRROR · EXCLUDED", "#e5484d");
    zones.machines?.forEach(zone => {
      const points = scale(zone.points);
      add(0, 0, duration, zoneFill(points, "#a78bfa", width, height, .12));
      add(0, 0, duration, polygon(points, "#a78bfa", width, height));
      first(points, zone.name, "#a78bfa");
    });
  }
  const slotBoxes = scaleSlotBoxes(output.physicalSlots ?? [], width, height);
  output.frames.forEach((frame, index) => {
    const end = Math.min(duration, output.frames[index + 1]?.t ?? duration, frame.t + 1 / sampleFps + 0.03);
    add(3, frame.t, end, label(frame.reused
      ? "Fast scan: detection reused at " + frame.t.toFixed(2) + "s"
      : "Observed " + frame.t.toFixed(2) + "s", 14, 14));
    if (display.showZones) slotBoxes.forEach((box, si) => {
      const hex = frame.slotObservations?.[si] === "unknown" ? "#94a3b8" :
        frame.slotPending[si] ? "#f5a300" : frame.slotStates[si] ? "#34d399" : "#f87171";
      add(1, frame.t, end, drawBox(box, hex));
      add(2, frame.t, end, label(String(si + 1), box[0] + 1, box[1] - 2, hex));
    });
    if (frame.reused) return;
    if (!display.showBoxes) return;
    const equipment = display.steadyBoxes && frame.displayEquipment
      ? frame.displayEquipment
      : frame.equipment.map(det => ({ det, stale: false, observedAt: frame.t }));
    for (const item of equipment) {
      const det = item.det;
      const cx = (det.x0 + det.x1) / 2, cy = (det.y0 + det.y1) / 2;
      const onRack = pointInPolygon(cx, cy, rackMain) || pointInPolygon(cx, cy, rackCenter);
      const hex = item.stale ? "#94a3b8" : onRack ? "#b6f09c" : "#ffb020";
      add(1, frame.t, end, drawBox([det.x0, det.y0, det.x1, det.y1], hex));
      add(2, frame.t, end, label(item.stale ? `Last seen ${clock(item.observedAt)}` :
        `${det.cls === "barbell" ? "barbell " : ""}${Math.round(det.conf * 100)}%`,
        det.x0, Math.max(13, det.y0 - 4), hex));
    }
    for (const person of frame.persons) {
      const id = output.trackIdentity[person.trackId];
      const group = output.identities.find(identity => identity.identity === id);
      const hex = trackColor(group?.trackIds[0] ?? person.trackId);
      add(1, frame.t, end, drawBox(person.box, hex));
      add(2, frame.t, end, label((id ? `${id} · T${person.trackId}` : `Track ${person.trackId}`)
        + (person.carrying ? " · CARRYING" : ""),
        person.box[0], Math.max(0, person.box[1] - width / 58), hex));
    }
  });
  const banners = new Map<number, string[]>();
  for (const event of output.events) {
    const group = banners.get(event.t) ?? [];
    group.push(event.kind + (event.slot != null ? " · slot " + (event.slot + 1) : ""));
    banners.set(event.t, group);
  }
  const times = [...banners.keys()].sort((a, b) => a - b);
  times.forEach((at, index) => add(4, at, Math.min(duration, at + 2.2, times[index + 1] ?? duration),
    label(banners.get(at)!.slice(0, 4).join("    "), 14, height / 18, "#ffd685")));
  return lines.join("\n") + "\n";
}

export function buildEquipmentAss(samples: Array<{ t: number; plates: Array<{ x0:number; y0:number; x1:number; y1:number }> }>,
  zones: Array<{ name:string; points:Array<[number,number]> }>, width:number, height:number, duration:number) {
  const lines = ASS_HEADER(width,height);
  const add = (from:number,to:number,text:string) => {
    if (text && to>from) lines.push("Dialogue: 1,"+stamp(from)+","+stamp(to)+",Mark,,0,0,0,,"+text);
  };
  const safe = (name:string) => name.replace(/[{}\\\r\n]/g," ");
  for (const zone of zones) {
    const points = zone.points.map(([x,y]):[number,number] => [x*width,y*height]);
    add(0,duration,polygon(points,"#a78bfa",width,height));
    if (points[0]) add(0,duration,label("Calibrated "+safe(zone.name),points[0][0],points[0][1]));
  }
  samples.forEach((sample,i) => {
    const end=Math.min(duration,samples[i+1]?.t ?? sample.t+1,sample.t+1);
    add(sample.t,end,label("Observed "+sample.t.toFixed(2)+"s",14,14));
    for(const p of sample.plates) add(sample.t,end,polygon([[p.x0,p.y0],[p.x1,p.y0],[p.x1,p.y1],[p.x0,p.y1]],"#34d399",width,height));
  });
  return lines.join("\n");
}
