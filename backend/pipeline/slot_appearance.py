"""Rack-slot appearance and wrist evidence for a fixed camera position."""
import base64
from dataclasses import dataclass
from functools import lru_cache
import json
import math
from pathlib import Path
import subprocess

import cv2
import numpy as np

CONTACT_RATE = 3
MAX_HIDDEN_SECONDS = 4
MAX_HOLD_OCCLUSION = 2


def read_slot_appearance(pixels, occupied, empty, *, max_error, min_margin):
    """Classify a fixed rack crop only when it matches one physical state."""
    image = np.asarray(pixels, dtype=np.float32)
    occupied_error = float(np.mean(np.abs(image - occupied)))
    empty_error = float(np.mean(np.abs(image - empty)))
    if occupied_error <= max_error and empty_error - occupied_error >= min_margin:
        return 'occupied'
    if empty_error <= max_error and occupied_error - empty_error >= min_margin:
        return 'empty'
    return 'unknown'


@dataclass(frozen=True)
class SlotChange:
    kind: str
    previous_visible_at: float | None
    changed_at: float
    confirmed_at: float


@dataclass(frozen=True)
class WristContact:
    crop: tuple[float, float, float, float]
    bodies: tuple[tuple[float, tuple[float, float, float, float]], ...]


class SlotChangeTracker:
    """Advance a single visible segment, keeping only confirmed changes."""

    def __init__(self, history):
        self.history = history
        self.changes = []
        self.previous_visible_at = None
        self.last_read_at = None

    def update(self, t, observation, step):
        if observation == 'unknown':
            if self.history.candidate:
                self.history.candidate['last'] = None
            return
        if self.last_read_at is not None and t - self.last_read_at > MAX_HOLD_OCCLUSION + 1e-6:
            self.history.candidate = None
        self.last_read_at = t
        onset = self.history.update(observation, t, step, observation == 'occupied')
        if onset is not None:
            kind = 'TAKE' if observation == 'empty' else 'RETURN'
            self.changes.append(SlotChange(kind, self.previous_visible_at, onset, t))
        if observation == self.history.state:
            self.previous_visible_at = t


def observe_slot_changes(readings, history, step):
    tracker = SlotChangeTracker(history)
    for t, observation in readings:
        tracker.update(t, observation, step)
    return tracker.changes


def unique_wrist_contact(observations):
    """Return a contact only when one tracked person covers multiple samples."""
    tracks = {tid for _, tid, _ in observations}
    if None in tracks or len(tracks) != 1 or len({t for t, _, _ in observations}) < 2:
        return None
    return min(observations, key=lambda row: (row[2], row[0]))


def unique_grip_contact(sightings, *, sequential=False):
    observations = [(t, tid, distance) for grip in sightings for t, tid, _, distance in grip]
    contact = unique_wrist_contact(observations)
    if contact is None or len(sightings) == 1:
        return contact
    if len(sightings) != 2:
        return None
    # A paired position needs separate evidence for each grip. A single wrist
    # near two adjacent weights cannot establish removal of the pair.
    times = [{hand: sorted({t for t, _, side, _ in grip if side == hand}) for hand in (0, 1)}
             for grip in sightings]
    for hand in (0, 1):
        first, second = times[0][hand], times[1][1 - hand]
        if min(len(first), len(second)) < 2:
            continue
        separate = first[1] + .4 <= second[-2] or second[1] + .4 <= first[-2]
        if not sequential or separate:
            return contact
    return None


def wrist_track_across_gap(poses, index, box, sample_rate):
    """Bridge one unassigned pose with unambiguous body overlap on both sides."""
    from .all_rack_pipeline import iou

    def near(sample):
        return [(other, tid) for other, tid in sample.items() if iou(box, other) >= .35]

    if len(near(poses[index])) != 1:
        return None
    before_after = []
    for direction in (-1, 1):
        matches = []
        for offset in range(1, int(.4 * sample_rate) + 1):
            adjacent = index + direction * offset
            if not 0 <= adjacent < len(poses):
                break
            matches = near(poses[adjacent])
            if matches:
                break
        if len(matches) != 1 or matches[0][1] is None or iou(box, matches[0][0]) < .7:
            return None
        before_after.append(matches[0][1])
    if before_after[0] == before_after[1]:
        return before_after[0]
    return None


@dataclass(frozen=True)
class Cam04View:
    x: int
    y: int
    width: int
    height: int
    kind: str

    def box(self, box):
        left, top, right, bottom = box
        # The fixed player viewport places both landmarks one native pixel lower.
        shift = int(self.kind == 'viewport')
        return (self.x + left * self.width / 2560, self.y + (top + shift) * self.height / 1440,
                self.x + right * self.width / 2560, self.y + (bottom + shift) * self.height / 1440)

    def crop(self, rgb, box, origin=(0, 0)):
        left, top, right, bottom = box
        ox, oy = origin
        if self.kind == 'native':
            return rgb[top - oy:bottom - oy, left - ox:right - ox]
        x, y, _, _ = self.box(box)
        sx, sy = self.width / 2560, self.height / 1440
        inverse = np.asarray([[sx, 0, x - ox + (sx - 1) / 2], [0, sy, y - oy + (sy - 1) / 2]])
        return cv2.warpAffine(rgb, inverse, (right-left, bottom-top), flags=cv2.INTER_LINEAR | cv2.WARP_INVERSE_MAP,
                              borderMode=cv2.BORDER_REPLICATE)


def cam04_view(width, height):
    """Offer only the measured views. The frame still has to pass registration."""
    if (width, height) == (2560, 1440):
        return Cam04View(0, 0, width, height, 'native')
    if (width, height) == (1612, 908):
        return Cam04View(0, 0, width, height, 'viewport')
    if (width, height) == (1680, 1050):
        return Cam04View(34, 90, 1612, 908, 'viewport')
    return None


@lru_cache(maxsize=1)
def cam04_reference():
    profile = json.loads((Path(__file__).parent / 'calibrations' / 'cam04-appearance.json').read_text())

    def png_pixels(value):
        compressed = np.frombuffer(base64.b64decode(value), np.uint8)
        return cv2.cvtColor(cv2.imdecode(compressed, cv2.IMREAD_COLOR), cv2.COLOR_BGR2RGB).astype(np.float32)

    positions = []
    for position in profile['positions']:
        patches = [(tuple(p['box']), png_pixels(p['occupiedPng']), png_pixels(p['emptyPng']))
                   for p in position['patches']]
        left, top, right, bottom = zip(*(p[0] for p in patches))
        positions.append(dict(id=position['id'], view=position['view'], patches=patches,
            box=(min(left), min(top), max(right), max(bottom)), grips=position.get('grips', []),
            approach=tuple(position.get('approachCrop', profile['approachCrop'])),
            returnGrip=position.get('returnGrip'),
            contactFps=position.get('contactFps', CONTACT_RATE)))
    def anchors(key):
        return [(tuple(a['box']), png_pixels(a['png'])) for a in profile[key]]

    return dict(positions=positions, approach=tuple(profile['approachCrop']),
                anchors=anchors('anchors'), nativeAnchors=anchors('nativeAnchors'))


def registered_cam04(rgb, reference, view):
    anchors = reference['nativeAnchors'] if view.kind == 'native' else reference['anchors']
    for box, pixels in anchors:
        patch = view.crop(rgb, box)
        if patch.shape != pixels.shape:
            return False
        error = np.mean(np.abs(patch - pixels))
        if view.kind == 'native':
            if error > 18:
                return False
        elif error > 32 or cv2.matchTemplate(patch.astype(np.float32), pixels, cv2.TM_CCOEFF_NORMED)[0, 0] < .88:
            return False
    return True


def read_cam04_position(rgb, position, view):
    states = {read_slot_appearance(view.crop(rgb, box), occupied, empty, max_error=19, min_margin=16)
              for box, occupied, empty in position['patches']}
    return states.pop() if len(states) == 1 else 'unknown'


def visible_segments(readings):
    """Break vacancy identity when the position is unobservable for too long."""
    segment = []
    last_visible = None
    for t, observation in readings:
        if observation != 'unknown':
            if last_visible is not None and t - last_visible > MAX_HIDDEN_SECONDS:
                yield segment
                segment = []
            last_visible = t
        if last_visible is not None:
            segment.append((t, observation))
    if segment:
        yield segment


@lru_cache(maxsize=1)
def pose_model(model_path):
    from ultralytics import YOLO
    return YOLO(model_path)


def verify_wrist_contact(source, change, box, approach, source_bounds, check_cancel, *,
                         view=None, grips=(), contact_rate=CONTACT_RATE, sequential_grips=False, source_offset=0):
    """Search only the short visibility gap around a confirmed slot change."""
    from .all_rack_pipeline import Config, INPUT, PERSON_CONF, ROOT, VideoAnalysis, _shutdown_subprocess

    previous = change.previous_visible_at
    if previous is None or change.changed_at - previous > MAX_HIDDEN_SECONDS:
        return None
    model_path = ROOT / 'yolov8n-pose.pt'
    if not model_path.is_file():
        return None
    model = pose_model(model_path)
    x, y, w, h = approach
    crop = (x, y, x + w, y + h)
    left, top, right, bottom = view.box(crop) if view is not None else crop
    left, top, right, bottom = math.floor(left), math.floor(top), math.ceil(right), math.ceil(bottom)
    width, height = right - left, bottom - top
    centre_x, centre_y = (box[0] + box[2]) / 2, (box[1] + box[3]) / 2
    start = max(source_bounds[0], previous - 1)
    end = min(source_bounds[1], change.changed_at + 1 / contact_rate)
    count = math.ceil((end - start) * contact_rate - 1e-6)
    if count <= 0:
        return None
    video_filter = (f'fps={contact_rate}:start_time=0:round=up:eof_action=pass,'
                    f'crop={width}:{height}:{left}:{top}:exact=1')
    analysis = VideoAnalysis(Config(sampleFps=contact_rate), w, h)
    decoder = subprocess.Popen(['ffmpeg', '-nostdin', '-v', 'error', '-threads', '2', *INPUT,
        '-ss', str(start-source_offset), '-i', str(source), '-an', '-vf', video_filter, '-frames:v', str(count),
        '-threads', '1', '-pix_fmt', 'rgb24', '-f', 'rawvideo', '-'], stdout=subprocess.PIPE,
        stderr=subprocess.DEVNULL)
    wrist_samples = []
    poses = [{} for _ in range(count)]
    seen_pixels = set()
    try:
        for index in range(count):
            check_cancel()
            pixels = decoder.stdout.read(width * height * 3)
            if len(pixels) != width * height * 3:
                return None
            if (digest := hash(pixels)) in seen_pixels:
                continue
            seen_pixels.add(digest)
            rgb = np.frombuffer(pixels, np.uint8).reshape(height, width, 3)
            if view is not None:
                rgb = view.crop(rgb, crop, (left, top))
            t = start + index / contact_rate
            pose = model.predict(rgb[:, :, ::-1].copy(), imgsz=640, conf=.35, device='cpu', verbose=False)[0]
            boxes = [tuple(float(v) for v in row) for row in pose.boxes.xyxy.cpu().numpy()]
            detections = [(b, 'person', float(c)) for b, c in zip(boxes, pose.boxes.conf.cpu().numpy())]
            people = {p['box']: p['trackId'] for p in analysis.people(rgb, detections, t) if not p['weak']}
            poses[index] = {b: people.get(b) for b in boxes}
            if t < previous - (.5 if grips else .1) or pose.keypoints is None:
                continue
            for (b, _, confidence), keypoints in zip(detections, pose.keypoints.data.cpu().numpy()):
                for hand, (wx, wy, wrist_confidence) in enumerate(keypoints[[9, 10]]):
                    if wrist_confidence < .7:
                        continue
                    point = (float(wx) + x, float(wy) + y)
                    distance = math.dist(point, (centre_x, centre_y))
                    matches = [grip for grip, (gx, gy, gr, gb) in enumerate(grips)
                               if gx <= point[0] < gr and gy <= point[1] < gb]
                    if not grips and distance <= 25:
                        matches = [0]
                    if matches:
                        wrist_samples.append((index, b, confidence, hand, distance, matches))
        if decoder.wait() != 0:
            return None
    finally:
        _shutdown_subprocess(decoder, close_stdout=True)
    sightings = [[] for _ in range(len(grips) or 1)]
    bodies = {}
    for index, body, confidence, hand, distance, matches in wrist_samples:
        tid = poses[index][body]
        if tid is None and confidence >= PERSON_CONF:
            tid = wrist_track_across_gap(poses, index, body, contact_rate)
        t = start + index / contact_rate
        absolute = tuple(value + (x if i % 2 == 0 else y) for i, value in enumerate(body))
        bodies[t, tid] = view.box(absolute) if view is not None else absolute
        for grip in matches:
            sightings[grip].append((t, tid, hand, distance))
    contact = unique_grip_contact(sightings, sequential=sequential_grips)
    if contact is None:
        return None
    _, actor, _ = contact
    return WristContact((left, top, right, bottom),
                        tuple((t, body) for (t, tid), body in bodies.items() if tid == actor))
