import { useEffect, useRef, useState } from "react";
import { downloadFile, fmtClock } from "./shared";
import { randomId } from "./randomId";
import { buildEquipmentAss } from "./live/markedAss";
import { encodeMedia } from "./live/media";
import { analyzeUpload, type EquipmentSample } from "./live/backendAnalysis";
import { releaseSource, stageSource } from "./live/media";
import { seekVideo } from "./live/videoPlayback";
import { countZonePlates, validEquipmentZones, equipmentCalibration, type EquipmentZone } from "./live/equipmentZones";
type Sample = EquipmentSample;
type Metadata = {
  width: number;
  height: number;
  duration: number;
};
type Props = {
  disabled: boolean;
  modelReady: boolean;
  onBusy: (busy: boolean) => void;
  cameraName?: string;
  stepLabel?: string;
};
export function EquipmentVideo({
  disabled,
  modelReady,
  onBusy,
  cameraName = "Plates & machines",
  stepLabel = "3",
}: Props) {
  const [file, setFile] = useState<File>();
  const [url, setUrl] = useState("");
  const [meta, setMeta] = useState<Metadata>();
  const [zones, setZones] = useState<EquipmentZone[]>([]);
  const [active, setActive] = useState("");
  const [zoneName, setZoneName] = useState("");
  const [zoneType, setZoneType] = useState<EquipmentZone["type"]>("machine");
  const [editing, setEditing] = useState(false);
  const [samples, setSamples] = useState<Sample[]>([]);
  const [selected, setSelected] = useState(0);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const video = useRef<HTMLVideoElement>(null);
  const captureVideo = useRef<HTMLVideoElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const preview = useRef<HTMLCanvasElement>(null);
  const controller = useRef<AbortController | null>(null);
  const dragging = useRef<number | null>(null);
  const importFile = useRef<HTMLInputElement>(null);
  const busyRef = useRef(false);
  const analyzedZones = useRef<EquipmentZone[] | null>(null);
  const sample = samples[selected];
  const storageKey = file ? "allrack-equipment-zones:" + JSON.stringify([file.name, file.size, file.lastModified]) : "";
  useEffect(() => () => {
    controller.current?.abort();
  }, []);
  useEffect(() => () => {
    if (url) URL.revokeObjectURL(url);
  }, [url]);
  const draw = () => {
    if (!meta || !canvas.current) return;
    const c = canvas.current;
    c.width = meta.width;
    c.height = meta.height;
    const g = c.getContext("2d");
    if (!g) return;
    g.lineWidth = Math.max(2, meta.width / 600);
    g.font = `600 ${Math.max(13, meta.width / 80)}px Inter, sans-serif`;
    for (const zone of zones) {
      const points = zone.points.map(([x, y]) => [x * meta.width, y * meta.height]);
      if (!points.length) continue;
      g.strokeStyle = zone.type !== "plate_rack" ? "#a78bfa" : "#f5a300";
      g.fillStyle = zone.type !== "plate_rack" ? "rgba(167,139,250,.10)" : "rgba(245,163,0,.10)";
      g.beginPath();
      points.forEach(([x, y], i) => i ? g.lineTo(x!, y!) : g.moveTo(x!, y!));
      if (points.length >= 3) {
        g.closePath();
        g.fill();
      }
      g.stroke();
      g.fillStyle = g.strokeStyle;
      g.fillText(zone.name, points[0]![0]!, Math.max(20, points[0]![1]! - 5));
      if (editing && active === zone.id) for (const [x, y] of points) {
        g.beginPath();
        g.arc(x!, y!, Math.max(5, meta.width / 180), 0, 2 * Math.PI);
        g.fill();
      }
    }
    if (sample) for (const plate of sample.plates) {
      g.strokeStyle = g.fillStyle = "#34d399";
      g.strokeRect(plate.x0, plate.y0, plate.x1 - plate.x0, plate.y1 - plate.y0);
      g.fillText(`Plate ${Math.round(plate.conf * 100)}%`, plate.x0, Math.max(20, plate.y0 - 5));
    }
  };
  useEffect(draw, [meta, zones, active, editing, sample]);
  const chooseVideo = (next?: File) => {
    if (!next || busyRef.current || disabled) return;
    setFile(next);
    setUrl(URL.createObjectURL(next));
    setMeta(undefined);
    setSamples([]);
    analyzedZones.current = null;
    setSelected(0);
    setMessage("");
    setError("");
    setEditing(false);
    setActive("");
    try {
      const raw: unknown = JSON.parse(localStorage.getItem("allrack-equipment-zones:" + JSON.stringify([next.name, next.size, next.lastModified])) ?? "null");
      setZones(validEquipmentZones(raw) ? raw : []);
    } catch {
      setZones([]);
    }
  };
  const point = (event: React.PointerEvent<HTMLCanvasElement>): [number, number] => {
    const rect = event.currentTarget.getBoundingClientRect();
    return [Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width)), Math.max(0, Math.min(1, (event.clientY - rect.top) / rect.height))];
  };
  const down = (event: React.PointerEvent<HTMLCanvasElement>) => {
    if (!editing || busy || disabled) return;
    const zone = zones.find(z => z.id === active);
    if (!zone) return;
    video.current?.pause();
    const [x, y] = point(event);
    const rect = event.currentTarget.getBoundingClientRect();
    const index = zone.points.findIndex(p => Math.hypot((p[0] - x) * rect.width, (p[1] - y) * rect.height) < 12);
    dragging.current = index >= 0 ? index : zone.points.length;
    if (index < 0) setZones(old => old.map(z => z.id === active ? {
      ...z,
      points: [...z.points, [x, y]]
    } : z));
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  const move = (event: React.PointerEvent<HTMLCanvasElement>) => {
    if (dragging.current === null || !editing || busy || disabled) return;
    const p = point(event);
    setZones(old => old.map(z => z.id === active ? {
      ...z,
      points: z.points.map((v, i) => i === dragging.current ? p : v)
    } : z));
  };
  const saveZones = () => {
    if (!meta || !validEquipmentZones(zones)) {
      setError("Each zone needs a name and at least three corners.");
      return;
    }
    try {
      localStorage.setItem(storageKey, JSON.stringify(zones));
      downloadFile("equipment-zones.json", JSON.stringify(equipmentCalibration(zones, meta.width, meta.height), null, 2), "application/json");
      setEditing(false);
      setError("");
      setMessage("Equipment zones saved for this video.");
    } catch {
      setError("Could not save the equipment zones in this browser.");
    }
  };
  const loadZones = async (f?: File) => {
    if (!f || !meta) return;
    try {
      const data = JSON.parse(await f.text());
      if (data.version !== 1 || data.width !== meta.width || data.height !== meta.height || !validEquipmentZones(data.zones)) {
        throw new Error("Choose equipment-zones.json for this video resolution.");
      }
      setZones(data.zones);
      setActive(data.zones[0]?.id ?? "");
      setEditing(true);
      setError("");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Invalid calibration file.");
    }
  };
  const run = async () => {
    if (!file || !meta || !captureVideo.current || busyRef.current || disabled || !modelReady) return;
    const abort = new AbortController();
    controller.current = abort;
    busyRef.current = true;
    setBusy(true);
    onBusy(true);
    setError("");
    setSamples([]);
    setSelected(0);
    setEditing(false);
    try {
      video.current?.pause();
      const activeZones = zones.length && validEquipmentZones(zones) ? zones : [];
      analyzedZones.current = activeZones;
      const { result } = await analyzeUpload<{ frames: Sample[] }>(file,
        { sampleFps: 1, equipmentOnly: true, equipmentZones: activeZones }, abort.signal, ({ frame, done, total }) => {
          setMessage(`Analysing plates · ${done}/${total} samples · ${fmtClock(frame.t)}`);
          setSamples([frame]);
          setSelected(0);
          const source = captureVideo.current;
          const canvas = preview.current;
          if (!source || !canvas) return;
          void seekVideo(source, frame.t, abort.signal, 4000).then(() => {
            if (abort.signal.aborted || source.readyState < 2 || Math.abs(source.currentTime - frame.t) > 0.15) return;
            canvas.width = meta.width;
            canvas.height = meta.height;
            canvas.getContext("2d")?.drawImage(source, 0, 0);
          }).catch(() => null);
        }, { retainJob: false });
      setSamples(result.frames);
      setSelected(result.frames.length - 1);
      const latest = result.frames.at(-1);
      if (latest && captureVideo.current && preview.current) {
        await seekVideo(captureVideo.current, latest.t, abort.signal);
        preview.current.getContext("2d")?.drawImage(captureVideo.current, 0, 0, meta.width, meta.height);
      }
      setMessage(`Analysis complete · ${result.frames.length} samples at 1 fps · server job removed`);
    } catch (e) {
      if (abort.signal.aborted) setMessage("Stopped · available observations are shown below.");else setError(e instanceof Error ? e.message : "Plate analysis failed.");
    } finally {
      controller.current = null;
      busyRef.current = false;
      setBusy(false);
      onBusy(false);
    }
  };
  const exportVideo = async () => {
    if (!file || !meta || !samples.length || busyRef.current || disabled) return;
    busyRef.current=true; setBusy(true); onBusy(true); setError("");
    const abort=new AbortController(); controller.current=abort;
    let source:string|null=null;
    try {
      setMessage("Encoding marked H.264 video…");
      source=await stageSource(file,abort.signal);
      if (!source) throw new Error("The local FFmpeg service is required for MP4 export.");
      const marks=buildEquipmentAss(samples,zones,meta.width,meta.height,meta.duration);
      const blob=await encodeMedia(source,"equipment",abort.signal,{marks});
      const link=document.createElement("a");
      const url=URL.createObjectURL(blob);
      link.href=url;link.download="equipment-marked.mp4";link.click();
      setTimeout(()=>URL.revokeObjectURL(url),60000);
      setMessage("Marked H.264 MP4 exported.");
    } catch(e) {
      setError(e instanceof Error ? e.message : "Video export failed.");
    } finally {
      if(source) await releaseSource(source);
      controller.current=null;busyRef.current=false;setBusy(false);onBusy(false);
    }
  };

  const clearRun = () => {
    if (busyRef.current || busy) return;
    controller.current?.abort();
    setSamples([]);
    setSelected(0);
    analyzedZones.current = null;
    setMessage("");
    setError("");
  };

  const inspect = async (index: number) => {
    if (busy || !samples[index] || !video.current || !meta) return;
    try {
      await seekVideo(video.current, samples[index]!.t);
      setSelected(index);
      if (preview.current) {
        preview.current.width = meta.width;
        preview.current.height = meta.height;
        preview.current.getContext("2d")?.drawImage(video.current, 0, 0);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not read this frame.");
    }
  };
  const counts = sample && meta ? (zones === analyzedZones.current && sample.zoneCounts
    ? sample.zoneCounts : countZonePlates(sample.plates, zones, meta.width, meta.height)) : null;
  return <div className="card" style={{ marginTop: 0 }}>
    <div className="card-head">
      <div>
        <h3>{stepLabel} · {cameraName} — second camera angle</h3>
        <p className="sub">Separate feed for benches, machines and plate racks — calibrate zones on this view, then analyse weight-plate visibility.</p>
      </div>
      <span className="chip amber">Camera 2</span>
    </div>
    <div style={{ padding: "0 18px 18px", display: "grid", gap: 12 }}>
      <label className="drop">
        <input type="file" accept="video/*,.mkv,.webm" className="hidden" disabled={busy || disabled} aria-label={`Upload ${cameraName} test video`}
          onChange={e => {
            chooseVideo(e.target.files?.[0]);
            e.currentTarget.value = "";
          }} />
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M12 16V4M7 9l5-5 5 5" /><path d="M4 20h16" /></svg>
        <b>Drop the plates / machines video here, or tap to browse</b>
        <span>MP4 / MOV / MKV · draw machine &amp; plate-rack polygons, then run plate analysis at 1 fps</span>
      </label>
      {url && <>
        <div style={{
          position: "relative"
        }}>
          <video ref={video} src={url} controls playsInline style={{
            width: "100%",
            display: busy || sample ? "none" : "block"
          }} onLoadedMetadata={e => {
            const v = e.currentTarget;
            if (v.videoWidth && v.videoHeight && Number.isFinite(v.duration)) setMeta({
              width: v.videoWidth,
              height: v.videoHeight,
              duration: v.duration
            });else setError("Could not read the video duration and dimensions.");
          }} />
          <canvas ref={preview} style={{
            width: "100%",
            display: busy || sample ? "block" : "none"
          }} />
          <canvas ref={canvas} aria-label="Equipment polygon calibration" onPointerDown={down} onPointerMove={move} onPointerUp={() => {
            dragging.current = null;
          }} onPointerCancel={() => {
            dragging.current = null;
          }} style={{
            position: "absolute",
            inset: 0,
            width: "100%",
            height: "100%",
            pointerEvents: editing ? "auto" : "none",
            touchAction: "none"
          }} />
        </div>
        <video ref={captureVideo} src={url} muted playsInline preload="auto" aria-hidden="true" style={{
          position: "fixed",
          left: -10000,
          width: 1,
          height: 1
        }} />
        <p className="sub">{file?.name}{sample ? ` · ${fmtClock(sample.t)} · ${sample.plates.length} visible plate detection(s)` : ""}</p>
        <p className="sub">Machines and plate racks use your saved polygons. The model supplies plate detections. Counts describe visible boxes in this frame.</p>
        <p className="sub">{zones.filter(z => z.type !== "plate_rack").length} calibrated machine/bench region(s) · {zones.filter(z => z.type === "plate_rack").length} calibrated plate-rack region(s). Automatic machine and rack classes are unavailable in this model.</p>
        <div className="sample-btns">
          <button className="btn ghost sm" disabled={busy || disabled || !meta} onClick={() => {
            setEditing(!editing);
            video.current?.pause();
          }}> {editing ? "Done editing zones" : "Calibrate equipment zones"}</button>
          <button className="btn ghost sm" disabled={busy || disabled || !meta} onClick={() => importFile.current?.click()}>Load equipment zones</button>
          <input ref={importFile} className="hidden" type="file" accept=".json" onChange={e => {
            void loadZones(e.target.files?.[0]);
            e.currentTarget.value = "";
          }} />
        </div>
        {editing && <div style={{
          display: "grid",
          gap: 8
        }}>
          <p className="sub">Add a named zone, click its corners on the frame and drag corners to adjust. Pause on a clear view before saving.</p>
          <div className="sample-btns">
            <input aria-label="Equipment zone name" placeholder="Zone name" maxLength={80} value={zoneName} onChange={e => setZoneName(e.target.value)} />
            <select aria-label="Equipment zone type" value={zoneType} onChange={e => setZoneType((e.target.value as EquipmentZone["type"]))}><option value="bench">Bench</option><option value="machine">Machine</option><option value="plate_rack">Plate rack</option></select>
            <button className="btn sm" disabled={!zoneName.trim()} onClick={() => {
              const id = randomId();
              setZones(old => [...old, {
                id,
                name: zoneName.trim(),
                type: zoneType,
                points: []
              }]);
              setActive(id);
              setZoneName("");
            }}>Add zone</button>
          </div>
          <div className="sample-btns">{zones.map(zone => <button key={zone.id} className={zone.id === active ? "btn sm" : "btn ghost sm"} onClick={() => setActive(zone.id)}>{zone.name} ({zone.points.length})</button>)}</div>
          <div className="sample-btns">
            <button className="btn ghost sm" disabled={!active} onClick={() => setZones(old => old.map(z => z.id === active ? {
              ...z,
              points: z.points.slice(0, -1)
            } : z))}>Undo corner</button>
            <button className="btn ghost sm" disabled={!active} onClick={() => {
              setZones(old => old.filter(z => z.id !== active));
              setActive("");
            }}>Delete selected zone</button>
            <button className="btn sm" disabled={!zones.length} onClick={saveZones}>Save equipment zones</button>
          </div>
        </div>}
        <div className="sample-btns">
          <button className="btn green" disabled={busy || disabled || !meta || editing || !modelReady} onClick={() => void run()}>Analyse plates video</button>
          {busy && <button className="btn red" onClick={() => controller.current?.abort()}>Stop plate analysis</button>}
          {samples.length > 0 && <button className="btn ghost sm" disabled={busy} onClick={() => downloadFile("equipment-analysis.json", JSON.stringify({
            videoName: file?.name,
            source: meta,
            zones,
            samples: samples.map(s => ({
              ...s,
              ...countZonePlates(s.plates, zones, meta!.width, meta!.height)
            }))
          }, null, 2), "application/json")}>Download plate analysis JSON</button>}
        </div>
        {!modelReady && <p role="status">Waiting for the equipment model to load. You can calibrate zones now.</p>}
        {message && <p role="status">{message}</p>}
        {error && <p role="alert">{error}</p>}
        {samples.length > 0 && <button className="btn ghost sm" disabled={busy || disabled} onClick={()=>void exportVideo()}>Download marked plates video (H.264 MP4)</button>}
        {samples.length > 0 && !busy && (
          <button className="btn ghost sm" disabled={disabled} onClick={clearRun}>Clear this run</button>
        )}
        {sample && <div className="sample-btns">
          <button className="btn ghost sm" disabled={busy || selected === 0} onClick={() => void inspect(selected - 1)}>Previous sample</button>
          <span>Sample {selected + 1}/{samples.length}</span>
          <button className="btn ghost sm" disabled={busy || selected + 1 >= samples.length} onClick={() => void inspect(selected + 1)}>Next sample</button>
        </div>}
        {counts && <div>{zones.map(zone => <p key={zone.id}>{zone.name} · {zone.type === "plate_rack" ? "Plate rack" : zone.type === "bench" ? "Bench" : "Machine"} · {counts.counts[zone.id]} visible plate(s)</p>)}
          <p className="sub">{counts.unassigned} plate detection(s) outside a unique zone or in overlapping zones.</p></div>}
      </>}
    </div>
  </div>;
}
