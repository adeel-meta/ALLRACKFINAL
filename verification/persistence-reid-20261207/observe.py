"""Collect independent CAM04, person and ReID observations for before/after replays."""
import argparse
import json
import math
from pathlib import Path
import subprocess
import time

import cv2
import numpy as np
import onnxruntime as ort

p = argparse.ArgumentParser()
p.add_argument("video")
p.add_argument("output")
args = p.parse_args()
root = Path(__file__).resolve().parents[2]
info = json.loads(subprocess.check_output(["ffprobe", "-v", "error", "-select_streams", "v:0",
    "-show_entries", "stream=width,height:format=duration", "-of", "json", args.video], text=True))
w, h = info["streams"][0]["width"], info["streams"][0]["height"]
duration = float(info["format"]["duration"])
count = math.ceil(duration * .5)
scale = min(640 / w, 640 / h)
iw, ih = round(w * scale), round(h * scale)
px, py = (640 - iw) // 2, (640 - ih) // 2
opts = ort.SessionOptions()
opts.intra_op_num_threads = 2
opts.inter_op_num_threads = 1
opts.add_session_config_entry("session.intra_op.allow_spinning", "0")
models = {name: ort.InferenceSession(str(root / path), opts, providers=["CPUExecutionProvider"])
    for name, path in [("rack", "weights/cam04cctv-v1.onnx"), ("person", "weights/yolov8n.onnx"), ("reid", "models/yolo26n-reid.onnx")]}

def detect(model, x, names, threshold):
    raw = model.run(None, {model.get_inputs()[0].name: x})[0][0]
    scores = raw[4:].max(axis=0)
    classes = raw[4:].argmax(axis=0)
    candidates = np.flatnonzero(scores >= threshold)
    result = []
    for i in candidates[np.argsort(-scores[candidates])]:
        cx, cy, bw, bh = raw[:4, i]
        cls = int(classes[i])
        x0, x1 = [float(np.clip((v - px) / scale, 0, w)) for v in (cx-bw/2, cx+bw/2)]
        y0, y1 = [float(np.clip((v - py) / scale, 0, h)) for v in (cy-bh/2, cy+bh/2)]
        area = (x1-x0)*(y1-y0)
        if area <= 0 or cls >= len(names):
            continue
        duplicate = False
        for old in result:
            if old["cls"] != names[cls]:
                continue
            overlap = max(0, min(x1, old["x1"])-max(x0, old["x0"])) * max(0, min(y1, old["y1"])-max(y0, old["y0"]))
            if overlap / (area+(old["x1"]-old["x0"])*(old["y1"]-old["y0"])-overlap) > .45:
                duplicate = True
                break
        if not duplicate:
            result.append(dict(x0=x0, y0=y0, x1=x1, y1=y1, cls=names[cls], conf=float(scores[i])))
    return result

def embedding(frame, person):
    l, t = max(0, int(person["x0"])), max(0, int(person["y0"]))
    r, b = min(w, max(l+1, round(person["x1"]))), min(h, max(t+1, round(person["y1"])))
    crop = cv2.resize(frame[t:b, l:r], (128, 256)).astype(np.float32) / 255
    crop = (crop - np.array([.485, .456, .406])) / np.array([.229, .224, .225])
    crop = np.ascontiguousarray(crop.transpose(2, 0, 1)[None], dtype=np.float32)
    model = models["reid"]
    vec = model.run(None, {model.get_inputs()[0].name: crop})[0].ravel()
    return (vec / (np.linalg.norm(vec) or 1)).tolist()

decoder = subprocess.Popen(["ffmpeg", "-v", "error", "-threads", "2", "-i", args.video, "-an",
    "-vf", "fps=0.5:start_time=0:round=up:eof_action=pass", "-frames:v", str(count),
    "-threads", "1", "-pix_fmt", "rgb24", "-f", "rawvideo", "-"], stdout=subprocess.PIPE)
started = time.monotonic()
with open(args.output, "x", buffering=1) as output:
    for i in range(count):
        raw = decoder.stdout.read(w*h*3)
        if len(raw) != w*h*3:
            raise RuntimeError(f"Incomplete sample {i}")
        frame = np.frombuffer(raw, np.uint8).reshape(h, w, 3)
        resized = np.full((640, 640, 3), 114, np.uint8)
        resized[py:py+ih, px:px+iw] = cv2.resize(frame, (iw, ih))
        tensor = np.ascontiguousarray(resized.transpose(2, 0, 1)[None], dtype=np.float32) / 255
        equipment = detect(models["rack"], tensor, ["dumbbell", "weight_plate", "barbell"], .25)
        people = detect(models["person"], tensor, ["person"], .18)
        vectors = [embedding(frame, det) if det["conf"] >= .4 else None for det in people]
        row = dict(t=i*2, width=w, height=h, equipment=equipment, persons=people, embeddings=vectors)
        output.write(json.dumps(row)+"\n")
        if i % 30 == 0:
            print(Path(args.video).name, i+1, count, round(time.monotonic()-started, 2), flush=True)
assert decoder.wait() == 0
print("complete", count, round(time.monotonic()-started, 2), flush=True)
