import { authenticatedFetch } from "@hatch/space-sdk/client";
import { useEffect, useRef, useState } from "react";

export const PORTRAIT_POSES = ["front", "right", "left"] as const;
export type PortraitPose = typeof PORTRAIT_POSES[number];
export type Portraits = Record<PortraitPose, Blob>;

type FaceCheck = {
  ok: boolean;
  message: string;
  face: { x: number; y: number; w: number; h: number; width: number; height: number } | null;
};

const guides = [
  { title: "1 · Front", instruction: "Look straight at the camera" },
  { title: "2 · Right", instruction: "Turn gently toward your right shoulder" },
  { title: "3 · Left", instruction: "Turn gently toward your left shoulder" },
];

function portraitFromVideo(video: HTMLVideoElement, face: FaceCheck["face"]): Promise<Blob> {
  const width = video.videoWidth, height = video.videoHeight;
  const cx = face ? (face.x + face.w / 2) * width / face.width : width / 2;
  const cy = face ? (face.y + face.h / 2) * height / face.height : height / 2;
  const side = Math.min(width, height, face ? Math.max(face.w * width / face.width,
    face.h * height / face.height) * 2.35 : height * .78);
  const sx = Math.max(0, Math.min(width - side, cx - side / 2));
  const sy = Math.max(0, Math.min(height - side, cy - side / 2));
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 512;
  const context = canvas.getContext("2d");
  if (!context) return Promise.reject(new Error("Could not capture the camera frame."));
  context.drawImage(video, sx, sy, side, side, 0, 0, 512, 512);
  return new Promise((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) :
    reject(new Error("Could not save the portrait.")), "image/jpeg", .92));
}

export function MemberPortraitCapture({ onComplete, onClose }: {
  onComplete: (photos: Portraits) => void;
  onClose: () => void;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const checkBusyRef = useRef(false);
  const captureBusyRef = useRef(false);
  const stableRef = useRef(0);
  const previousFaceRef = useRef<FaceCheck["face"]>(null);
  const lastFaceRef = useRef<FaceCheck["face"]>(null);
  const photosRef = useRef<Partial<Portraits>>({});
  const stepRef = useRef(0);
  const [step, setStep] = useState(0);
  const [ready, setReady] = useState(false);
  const [status, setStatus] = useState("Opening camera…");
  const [stable, setStable] = useState(0);
  const [autoAvailable, setAutoAvailable] = useState(true);
  const [previews, setPreviews] = useState<string[]>([]);
  const previewUrlsRef = useRef<string[]>([]);

  useEffect(() => {
    let stopped = false;
    if (!navigator.mediaDevices?.getUserMedia) {
      setStatus("This browser cannot open a camera. Use a browser on localhost with camera permission.");
      return;
    }
    navigator.mediaDevices.getUserMedia({ audio: false, video: {
      facingMode: "user", width: { ideal: 1280 }, height: { ideal: 720 },
    } }).then(async stream => {
      if (stopped) { stream.getTracks().forEach(track => track.stop()); return; }
      streamRef.current = stream;
      const video = videoRef.current;
      if (!video) return;
      video.srcObject = stream;
      await video.play();
      if (!stopped) { setReady(true); setStatus("Move close enough for a clear face portrait."); }
    }).catch(error => {
      if (!stopped) setStatus(error instanceof Error ? `Camera unavailable: ${error.message}` : "Camera unavailable.");
    });
    const escape = (event: KeyboardEvent) => { if (event.key === "Escape") onClose(); };
    window.addEventListener("keydown", escape);
    return () => {
      stopped = true;
      window.removeEventListener("keydown", escape);
      streamRef.current?.getTracks().forEach(track => track.stop());
      streamRef.current = null;
      previewUrlsRef.current.forEach(URL.revokeObjectURL);
    };
    // Camera lifecycle is tied to opening this capture dialog.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const capture = async (poseIndex: number, face: FaceCheck["face"]) => {
    const video = videoRef.current;
    if (!video || !ready || poseIndex !== stepRef.current || captureBusyRef.current) return;
    captureBusyRef.current = true;
    try {
      const blob = await portraitFromVideo(video, face);
      const pose = PORTRAIT_POSES[poseIndex]!;
      photosRef.current[pose] = blob;
      const url = URL.createObjectURL(blob);
      previewUrlsRef.current.push(url);
      setPreviews(prev => [...prev, url]);
      stableRef.current = 0;
      previousFaceRef.current = null;
      lastFaceRef.current = null;
      setStable(0);
      if (poseIndex === 2) {
        streamRef.current?.getTracks().forEach(track => track.stop());
        onComplete(photosRef.current as Portraits);
      } else {
        stepRef.current = poseIndex + 1;
        setStep(poseIndex + 1);
        setStatus(guides[poseIndex + 1]!.instruction);
      }
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "Could not capture this pose.");
    } finally {
      captureBusyRef.current = false;
    }
  };

  useEffect(() => {
    if (!ready || !autoAvailable) return;
    let cancelled = false;
    const interval = window.setInterval(async () => {
      const video = videoRef.current;
      if (!video || !video.videoWidth || checkBusyRef.current || captureBusyRef.current || cancelled) return;
      checkBusyRef.current = true;
      try {
        const canvas = document.createElement("canvas");
        canvas.width = 640;
        canvas.height = Math.round(640 * video.videoHeight / video.videoWidth);
        canvas.getContext("2d", { willReadFrequently: true })?.drawImage(video, 0, 0, canvas.width, canvas.height);
        const jpeg = await new Promise<Blob>((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error("Camera frame unavailable.")), "image/jpeg", .78));
        const response = await authenticatedFetch(`/api/member-capture/check?pose=${PORTRAIT_POSES[step]}`, {
          method: "POST", body: jpeg, headers: { "Content-Type": "image/jpeg" }, credentials: "same-origin",
        });
        if (!response.ok) throw new Error(`Automatic pose check unavailable (HTTP ${response.status}).`);
        const check = await response.json() as FaceCheck;
        if (cancelled || stepRef.current !== step || captureBusyRef.current) return;
        lastFaceRef.current = check.face;
        setStatus(check.message);
        const face = check.face;
        const prev = previousFaceRef.current;
        const still = !!face && !!prev && Math.abs(face.x - prev.x) < face.w * .12
          && Math.abs(face.y - prev.y) < face.h * .12;
        const count = check.ok ? (still ? stableRef.current + 1 : 1) : 0;
        previousFaceRef.current = check.ok ? face : null;
        stableRef.current = count;
        setStable(count);
        if (count >= 3 && face) {
          await capture(step, face);
        }
      } catch (error) {
        if (!cancelled) {
          setAutoAvailable(false);
          setStatus(error instanceof Error ? `${error.message} Use Capture now after framing your face.` : "Automatic check unavailable. Use Capture now.");
        }
      } finally {
        checkBusyRef.current = false;
      }
    }, 700);
    return () => { cancelled = true; window.clearInterval(interval); };
    // Capture is confined to the current pose; stepRef discards stale responses.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, step, autoAvailable]);

  return <div className="portrait-modal" role="dialog" aria-modal="true" aria-label="Guided member portrait capture">
    <div className="portrait-panel card">
      <div className="card-head"><div><h3>Create member avatar</h3><p className="sub">Three clear portraits: front, right, left</p></div>
        <button type="button" className="btn ghost sm" onClick={onClose} aria-label="Close camera">Close</button></div>
      <div className="portrait-body">
        <div className="portrait-steps">{guides.map((guide, index) => <span key={guide.title}
          className={`chip ${index < step ? "green" : index === step ? "blue" : "gray"}`}>{guide.title}</span>)}</div>
        <p><b>{guides[step]?.instruction}</b> · Keep one face centered, well lit and still.</p>
        <div className="portrait-camera">
          <video ref={videoRef} muted playsInline autoPlay aria-label="Live camera preview" />
          <span className="portrait-guide" aria-hidden="true" />
        </div>
        <p role="status" className="sub">{status}{autoAvailable && ready ? ` · steady ${Math.min(stable, 3)}/3` : ""}</p>
        <div className="portrait-preview">{previews.map((url, index) => <img key={url} src={url}
          alt={`${PORTRAIT_POSES[index]} portrait captured`} />)}</div>
        <div className="portrait-actions">
          <button type="button" className="btn ghost" onClick={onClose}>Cancel</button>
          <button type="button" className="btn" disabled={!ready || captureBusyRef.current} onClick={() => void capture(step, lastFaceRef.current)}>
            Capture now
          </button>
        </div>
        <p className="sub">Auto-capture waits for three steady, clear frames. Camera checks run on this PC; only the three chosen portraits are saved. Manual capture is available if pose detection cannot complete.</p>
      </div>
    </div>
  </div>;
}
