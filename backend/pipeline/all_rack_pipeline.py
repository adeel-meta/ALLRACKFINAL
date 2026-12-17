"""Canonical CAM 04 video analysis used by the operator console and batch CLI."""
from collections import Counter, OrderedDict, defaultdict, deque
from bisect import bisect_left, bisect_right
from operator import itemgetter
from dataclasses import dataclass, field
from fractions import Fraction
from functools import lru_cache
from hashlib import blake2s, sha256
import json
import logging
import math
import os
from pathlib import Path
import re
import statistics
import subprocess
from tempfile import TemporaryFile
import time
from types import SimpleNamespace

import cv2
import numpy as np
import onnxruntime as ort
from ultralytics.engine.results import Boxes

from identity.retained_botsort import REID_THRESHOLD, RetainedBoTSORT, lateral_step, upper_body_crop
from .live_evidence import LiveEvidence
from .session_identity import SessionMatcher, SessionViews
from .slot_appearance import (MAX_HIDDEN_SECONDS, SlotChangeTracker, cam04_reference, cam04_view, read_cam04_position,
                              registered_cam04, verify_wrist_contact)

ROOT = Path(__file__).resolve().parents[2]
FULL, HOLD, GRACE, EMPTY = 32, 10, 300, 10
RACK_CONF, PERSON_CONF = .25, .4
RACK_MAIN = [(1870, 380), (2100, 370), (1950, 1440), (1570, 1440)]
RACK_CENTER = [(850, 1110), (880, 670), (1280, 660), (1310, 1110)]
MIRROR = [(0, 252), (397, 252), (397, 662), (0, 662)]
RAIL_EDGES = [0, .0896, .1413, .1902, .2310, .2678, .4552, .6399, .6696, .6924, .7165,
              .7296, .7383, .7467, .7550, .7638, .7713, .7807, .7876, .7950, .8031,
              .8098, .8174, .8255, .8335, .8462, .8597, .8739, .8865, .8985, .9097, .9192, 1]
FORMATS = 'matroska,webm,mov,mp4,m4a,3gp,3g2,mj2'
INPUT = ['-protocol_whitelist', 'file', '-format_whitelist', FORMATS]
MODEL_PATHS = ('weights/cam04cctv-v1.onnx', 'weights/yolov8n.onnx',
               'models/yolo26n-reid.onnx', 'weights/person-worldv2.onnx')


def camera_calibration():
    """Persistent CAM 04 zones, shipped with the same API and CLI pipeline."""
    return json.loads((Path(__file__).parent/'calibrations'/'cam04.json').read_text())


def camera_zones():
    profile = camera_calibration()
    return {key: profile[key] for key in ('rackMain','rackCenter','mirror')}


@dataclass
class Config:
    sampleFps: float = 1
    graceSeconds: int = GRACE
    holdSeconds: int = HOLD
    rackFull: int = FULL
    confidence: float = RACK_CONF
    start: float = 0
    end: float | None = None
    slotBoxes: list | None = None
    emptyReferences: list | None = None
    zones: dict = field(default_factory=camera_zones)
    skipUnchanged: bool = False
    personDetail: bool = False
    personRecovery: bool | None = None
    cam04SlotAppearance: bool = True
    equipmentOnly: bool = False
    equipmentZones: list = field(default_factory=list)
    evidence: bool = True
    liveEvidence: bool = False
    allFrames: bool = False
    previewJpeg: bool = False
    detectorFps: int | None = None
    adaptiveTracking: bool = False

    @property
    def uses_native_frames(self):
        return self.allFrames or self.detectorFps is not None or self.adaptiveTracking

    def __post_init__(self):
        if type(self.adaptiveTracking) is not bool or (self.adaptiveTracking and
                (self.allFrames or self.detectorFps is not None or self.equipmentOnly or self.sampleFps != 5)):
            raise ValueError('Adaptive tracking requires 5 FPS event sampling and no fixed detector rate.')
        if type(self.previewJpeg) is not bool:
            raise ValueError('Invalid preview setting.')
        if self.personRecovery is None:
            self.personRecovery = self.personDetail
        if type(self.personRecovery) is not bool or type(self.personDetail) is not bool:
            raise ValueError('Invalid person detail setting.')
        if type(self.cam04SlotAppearance) is not bool:
            raise ValueError('Invalid CAM 04 slot evidence setting.')
        if type(self.liveEvidence) is not bool:
            raise ValueError('Invalid live evidence setting.')
        if type(self.allFrames) is not bool or (self.uses_native_frames and self.skipUnchanged):
            raise ValueError('Native frame analysis cannot skip unchanged frames.')
        if self.detectorFps is not None and (type(self.detectorFps) is not int
                or self.detectorFps not in (20, 30) or self.allFrames):
            raise ValueError('Choose every source frame or a detection rate of 20 or 30 FPS.')
        if not .5 <= self.sampleFps <= 5:
            raise ValueError('Invalid sampling rate.')
        for value, low, high in ((self.graceSeconds, 10, 900),
                                 (self.holdSeconds, 0, 60), (self.rackFull, 1, 200)):
            if type(value) is not int or not low <= value <= high:
                raise ValueError('Invalid rack rules.')
        if isinstance(self.confidence, bool) or not .01 <= self.confidence <= 1:
            raise ValueError('Invalid detection confidence.')
        if not math.isfinite(self.start) or self.start < 0 or (self.end is not None and
                (not math.isfinite(self.end) or self.end <= self.start)):
            raise ValueError('Invalid source time range.')
        if self.slotBoxes is not None:
            if len(self.slotBoxes) != FULL or any(len(b) != 4 or not
                (0 <= b[0] < b[2] <= 1 and 0 <= b[1] < b[3] <= 1) for b in self.slotBoxes):
                raise ValueError('Physical calibration requires 32 normalized boxes.')
            if any(intersection(b, other) for i, b in enumerate(self.slotBoxes) for other in self.slotBoxes[:i]):
                raise ValueError('Physical slot boxes cannot overlap.')
        if self.emptyReferences is not None:
            if len(self.emptyReferences) != FULL or any(ref is not None and
                    (len(ref) != 432 or any(type(v) is not int or not 0 <= v <= 255 for v in ref))
                    for ref in self.emptyReferences):
                raise ValueError('Invalid empty slot reference.')
        for key in ('rackMain', 'rackCenter', 'mirror'):
            if key in self.zones:
                validate_polygon(self.zones[key])
        machines = self.zones.get('machines', [])
        if len(machines) > 100:
            raise ValueError('Too many machine zones.')
        for zone in machines:
            validate_polygon(zone['points'])

        if len(self.equipmentZones) > 100 or len({z['id'] for z in self.equipmentZones}) != len(self.equipmentZones):
            raise ValueError('Invalid equipment zones.')
        for zone in self.equipmentZones:
            if zone['type'] not in ('bench', 'machine', 'plate_rack'):
                raise ValueError('Invalid equipment zone type.')
            validate_polygon([(x*2560,y*1440) for x,y in zone['points']])


def validate_polygon(points):
    if not 3 <= len(points) <= 100 or any(len(p) != 2 or not
            (0 <= p[0] <= 2560 and 0 <= p[1] <= 1440) for p in points):
        raise ValueError('Invalid calibration polygon.')


def area(box):
    return (box[2] - box[0]) * (box[3] - box[1])


def intersection(a, b):
    return max(0, min(a[2], b[2]) - max(a[0], b[0])) * max(0, min(a[3], b[3]) - max(a[1], b[1]))


def iou(a, b):
    overlap = intersection(a, b)
    return overlap / max(1e-6, area(a) + area(b) - overlap)


def centre(box):
    return ((box[0] + box[2]) / 2, (box[1] + box[3]) / 2)


def track_for_wrist_contact(contact, frames):
    """Resolve the rack actor against actual full-video tracks in the same frames."""

    if not contact.bodies:
        return None
    def frame_time(frame):
        return frame['t']

    start = bisect_left(frames, contact.bodies[0][0] - .22, key=frame_time)
    end = bisect_right(frames, contact.bodies[-1][0] + .22, key=frame_time)
    left, top, right, bottom = contact.crop
    runs = []
    previous_match = None
    for frame in frames[start:end]:
        at, body = min(contact.bodies, key=lambda row: abs(row[0] - frame['t']))
        if abs(at - frame['t']) > .22:
            continue
        matches = []
        for person in frame.get('persons', []):
            x0, y0, x1, y1 = person['box']
            cropped = (max(left, x0), max(top, y0), min(right, x1), min(bottom, y1))
            if cropped[0] >= cropped[2] or cropped[1] >= cropped[3]:
                continue
            overlap = iou(body, cropped)
            if overlap >= .35:
                matches.append((overlap, person))
        if not matches:
            continue
        matches.sort(key=lambda row: row[0], reverse=True)
        overlap, person = matches[0]
        if overlap < .55 or person['weak']:
            continue
        if len(matches) > 1 and overlap - matches[1][0] < .15:
            return None
        tid = person['trackId']
        if not runs or runs[-1][0] != tid:
            # The full-video tracker can change IDs during a single pose
            # track. Keep the ID at the end of the interaction only when two
            # stable runs meet across a short gap with the same body geometry.
            if previous_match is not None:
                previous_time, previous_body = previous_match
                if (len(runs) == 2 or frame['t'] - previous_time > .5
                        or iou(previous_body, body) < .65):
                    return None
            runs.append((tid, 0))
        runs[-1] = (tid, runs[-1][1] + 1)
        previous_match = (frame['t'], body)
    return runs[-1][0] if runs and all(count >= 2 for _, count in runs) else None


def inside(box, point):
    return box[0] <= point[0] <= box[2] and box[1] <= point[1] <= box[3]


def size(box):
    return min(box[2] - box[0], box[3] - box[1])


def box_json(box, label, confidence):
    return dict(zip(('x0', 'y0', 'x1', 'y1', 'cls', 'conf'), (*box, label, confidence)))


def probe(path, *, streaming=False, frame_metadata=False):
    input_options = ['-protocol_whitelist', 'http,tcp', '-format_whitelist', FORMATS] if streaming else INPUT
    data = json.loads(subprocess.check_output(['ffprobe', '-v', 'error', *input_options, '-select_streams', 'v:0',
        '-show_entries', 'stream=width,height,avg_frame_rate,nb_frames:format=duration', '-of', 'json', str(path)],
        timeout=None if streaming else 20))
    stream = data['streams'][0]
    width, height = stream['width'], stream['height']
    duration = float(data['format']['duration'])
    if not (2 <= width <= 4096 and 2 <= height <= 2160 and 0 < duration <= 86400):
        raise ValueError('Unsupported video dimensions or duration.')
    if frame_metadata:
        try:
            rate = float(Fraction(stream.get('avg_frame_rate', '0/0')))
        except (ValueError, ZeroDivisionError):
            rate = 0
        count = stream.get('nb_frames', '')
        return width, height, duration, rate, int(count) if str(count).isdigit() else 0
    return width, height, duration


@lru_cache(maxsize=1)
def inference_threads():
    """Use up to four CPU threads without ignoring an affinity or Docker CPU limit."""
    try:
        available = len(os.sched_getaffinity(0))
    except (AttributeError, OSError):
        available = os.cpu_count() or 1

    cgroups = Path('/sys/fs/cgroup')
    relative = ''
    try:
        relative = next((line[3:] for line in Path('/proc/self/cgroup').read_text().splitlines()
                         if line.startswith('0::')), '').lstrip('/')
    except OSError:
        pass
    group = cgroups / relative
    for path in (group, *(parent for parent in group.parents if parent.is_relative_to(cgroups))):
        try:
            quota, period = (path/'cpu.max').read_text().split()
            if quota != 'max':
                available = min(available, math.ceil(int(quota) / int(period)))
        except (OSError, ValueError, ZeroDivisionError):
            pass

    # Older Docker hosts expose CPU quotas in a separate cgroup v1 controller.
    for controller in ('cpu', 'cpu,cpuacct'):
        try:
            directory = cgroups / controller
            quota = int((directory/'cpu.cfs_quota_us').read_text())
            if quota > 0:
                period = int((directory/'cpu.cfs_period_us').read_text())
                available = min(available, math.ceil(quota / period))
        except (OSError, ValueError, ZeroDivisionError):
            pass
    requested = os.environ.get('ALLRACK_INFERENCE_THREADS')
    if requested is not None:
        try:
            requested = int(requested)
        except ValueError as error:
            raise ValueError('ALLRACK_INFERENCE_THREADS must be a positive integer.') from error
        if requested < 1:
            raise ValueError('ALLRACK_INFERENCE_THREADS must be a positive integer.')
        return max(1, min(available, requested))
    return max(1, min(available, 4))


@lru_cache(maxsize=4)
def session(index):
    model_path = ROOT / MODEL_PATHS[index]
    if not model_path.is_file():
        raise FileNotFoundError(f'Video analysis model is missing: {MODEL_PATHS[index]}')
    options = ort.SessionOptions()
    options.intra_op_num_threads = inference_threads()
    options.inter_op_num_threads = 1
    options.add_session_config_entry('session.intra_op.allow_spinning', '0')
    model = ort.InferenceSession(str(model_path), options, providers=['CPUExecutionProvider'])
    if index == 0:
        # Bounded cache for repeat evaluations in this worker. The model
        # owns its entries so a reload cannot reuse an older model's boxes.
        model.equipment_cache = OrderedDict()
    return model


def infer(model, tensor):
    return model.run(None, {model.get_inputs()[0].name: tensor})[0]


def tensor(rgb):
    return np.ascontiguousarray(rgb.transpose(2, 0, 1)[None], dtype=np.float32) / 255


def detect(model, frame, prepared, threshold, labels, person=False):
    pixels, scale, px, py = prepared
    height, width = frame.shape[:2]
    raw = infer(model, pixels)[0]
    scores = raw[4] if person else raw[4:].max(axis=0)
    classes = raw[4:].argmax(axis=0)
    candidates = np.flatnonzero((scores >= threshold) & ((classes == 0) if person else True))
    result = []
    for index in candidates[np.argsort(-scores[candidates], kind='stable')]:
        cx, cy, w, h = raw[:4, index]
        box = tuple(float(v) for v in (np.clip((cx-w/2-px)/scale, 0, width),
            np.clip((cy-h/2-py)/scale, 0, height), np.clip((cx+w/2-px)/scale, 0, width),
            np.clip((cy+h/2-py)/scale, 0, height)))
        label = labels[int(classes[index])]
        if area(box) > 0 and all(label != d[1] or iou(box, d[0]) <= .45 for d in result):
            result.append((box, label, float(scores[index])))
    return result


def merge_person_detections(primary, recovery):
    """Replace weak partial boxes without merging two overlapping people."""
    merged = list(primary)
    for candidate in recovery:
        box, _, confidence = candidate
        matches = []
        for index, (old, _, old_confidence) in enumerate(merged):
            overlap = intersection(box, old)
            if iou(box, old) >= .45 or (overlap >= .8*min(area(box), area(old)) and
                    math.dist(centre(box), centre(old)) <= .25*max(size(box), size(old))):
                matches.append((iou(box, old), index, old_confidence))
        if matches:
            _, index, old_confidence = max(matches)
            if confidence > old_confidence + .05:
                merged[index] = candidate
        else:
            merged.append(candidate)
    return merged


def suppress_partial_people(detections, active_boxes):
    """Prefer a continuing full body over a second crop of its upper body."""
    if len(detections) < 2 or not active_boxes:
        return detections
    keep = []
    for candidate in detections:
        part = candidate[0]
        # A wide box over two side-by-side people is not a third person.
        # Preserve the two independent boxes, including low-confidence ones
        # that BoT-SORT can use to maintain an occluded trajectory.
        width = part[2] - part[0]
        if width >= .70 * (part[3] - part[1]) and len(detections) >= 3:
            inside = [box for box, _, _ in detections
                      if box[2] - box[0] <= .8 * width and intersection(part, box) >= .75 * area(box)
                      and box[3] - box[1] >= .60 * (part[3] - part[1])]
            if any(abs(centre(a)[0] - centre(b)[0]) >= .45 * width and iou(a, b) < .15
                   for i, a in enumerate(inside) for b in inside[i+1:]):
                continue
        duplicate = False
        for body, _, _ in detections:
            if not upper_body_crop(part, body):
                continue
            # Two independent trajectories can overlap while people cross.
            if any(iou(old, part) >= .55 for old in active_boxes):
                continue
            if sum(iou(old, body) >= .60 for old in active_boxes) == 1:
                duplicate = True
                break
        if not duplicate:
            keep.append(candidate)
    return keep


def prepare(frame):
    h, w = frame.shape[:2]
    scale = min(640 / w, 640 / h)
    iw, ih = round(w * scale), round(h * scale)
    px, py = (640 - iw) // 2, (640 - ih) // 2
    rgb = np.full((640, 640, 3), 114, np.uint8)
    rgb[py:py+ih, px:px+iw] = cv2.resize(frame, (iw, ih))
    return tensor(rgb), scale, px, py


def embedding(frame, box):
    x0, y0, x1, y1 = box
    crop = frame[int(y0):max(int(y0)+1, round(y1)), int(x0):max(int(x0)+1, round(x1))]
    x = tensor(cv2.resize(crop, (128, 256)))
    x -= np.array([.485, .456, .406], dtype=np.float32)[None, :, None, None]
    x /= np.array([.229, .224, .225], dtype=np.float32)[None, :, None, None]
    vector = infer(session(2), x).ravel()
    return vector / (np.linalg.norm(vector) or 1)


class EquipmentTracks:
    def __init__(self, step=1):
        self.step = step
        self.tracks = {}
        self.labels = {}
        self.next_id = 1

    def update(self, detections, t):
        # Never use a track ID as item evidence across an unobserved sample.
        self.tracks = {key: old for key, old in self.tracks.items() if t - old[0] <= self.step + 1e-6}
        candidates = []
        by_detection, by_track = defaultdict(list), defaultdict(list)
        for index, (box, label, _) in enumerate(detections):
            for key, (_, previous) in self.tracks.items():
                if self.labels.get(key) != label:
                    continue
                overlap = iou(box, previous)
                if overlap > .22:
                    candidates.append((-overlap, index, key))
                    by_detection[index].append(overlap)
                    by_track[key].append(overlap)
        assigned = {}
        for negative, index, key in sorted(candidates):
            overlap = -negative
            # Preserve the ID only when each endpoint prefers this match.
            # A nearby second weight must not inherit an open pickup.
            if any(sum(value >= overlap - .12 for value in scores) != 1
                   for scores in (by_detection[index], by_track[key])):
                continue
            assigned[index] = key
        # Handheld equipment can move farther than its own box between samples.
        # Preserve a track only when both ends have one plausible remaining
        # match. Crowded alternatives remain separate rather than stealing IDs.
        nearby = []
        for index, (box, label, _) in enumerate(detections):
            if index in by_detection:
                continue
            for key, (seen, previous) in self.tracks.items():
                if key in by_track or self.labels.get(key) != label or not 0 < t-seen <= 1:
                    continue
                ratio = area(box) / max(area(previous), 1e-6)
                if .5 <= ratio <= 2 and math.dist(centre(box), centre(previous)) <= 3*max(size(box),size(previous)):
                    nearby.append((index, key))
        for index, key in nearby:
            if sum(i == index for i, _ in nearby) == 1 and sum(k == key for _, k in nearby) == 1:
                assigned[index] = key
        for index, det in enumerate(detections):
            key = assigned.get(index)
            if key is None:
                key = self.next_id
                self.next_id += 1
            self.tracks[key] = (t, det[0])
            self.labels[key] = det[1]
            yield key, det
        self.labels = {key: self.labels[key] for key in self.tracks}


class CarryOwnership:
    """Conservative body/item motion association, not hand pose evidence."""
    def __init__(self, step, scale):
        self.step, self.scale = step, scale
        self.items = {}

    def update(self, key, box, people, t):
        self.items = {k:v for k,v in self.items.items() if t-v['t'] <= 4}
        point = centre(box)
        covering = [p for p in people if inside(p['box'], point)]
        if len(covering) != 1 or covering[0]['weak']:
            self.items.pop(key, None)
            return None
        person = covering[0]
        left, top, right, bottom = person['box']
        height = bottom-top
        # Exclude objects above the chest and at/below the feet.
        if not top+.3*height <= point[1] <= bottom-.05*height:
            self.items.pop(key, None)
            return None
        relative = ((point[0]-left)/max(right-left,1), (point[1]-top)/max(height,1))
        old = self.items.get(key)
        valid = old is not None and old['owner'] == person['trackId'] and \
            0 < t-old['t'] <= min(3, 1.5*self.step) and math.dist(relative,old['relative']) <= .3
        origin = old['origin'] if valid else point
        hits = old['hits']+1 if valid else 1
        moved = math.dist(origin, point) >= max(5*self.scale, .4*size(box))
        self.items[key] = dict(t=t, owner=person['trackId'], relative=relative,
                               origin=origin, hits=hits, moved=moved)
        return person if hits >= 2 and moved else None


class RackPersistence:
    def __init__(self, step):
        self.step = step
        self.tracks = []
        self.samples = 0
        self.bins = None
        self.bin_hits = [0] * FULL

    def update(self, detections, t, reused):
        self.tracks = [row for row in self.tracks if t - row['t'] <= 3 * self.step]
        if not reused:
            self.samples += 1
        used = set()
        for box, _, _ in (() if reused else detections):
            matches = [r for i, r in enumerate(self.tracks) if i not in used and iou(r['box'], box) >= .5]
            if not matches:
                used.add(len(self.tracks))
                self.tracks.append(dict(box=box, t=t, hits=1, confirmed=False))
                continue
            row = max(matches, key=lambda r: iou(box, r['box']))
            used.add(next(i for i, r in enumerate(self.tracks) if r is row))
            if math.dist(centre(box), centre(row['box'])) > .25 * size(box):
                row.update(hits=0, confirmed=False)
            if t - row['t'] > 1.5 * self.step and not row['confirmed']:
                row['hits'] = 0
            row.update(box=box, t=t, hits=row['hits'] + 1, confirmed=row['confirmed'] or row['hits'] + 1 >= 3)
        latest = [r['box'] for r in self.tracks if r['confirmed'] and r['t'] == t]
        stale = [r['box'] for r in self.tracks if r['confirmed'] and r['t'] != t]
        return latest, stale

    def projection(self, raw):
        if self.bins is None:
            self.bins = list(raw)
        for i, occupied in enumerate(raw):
            self.bin_hits[i] = 0 if occupied == self.bins[i] else self.bin_hits[i] + 1
            if self.bin_hits[i] >= 3:
                self.bins[i] = occupied
                self.bin_hits[i] = 0
        return list(self.bins)


class SlotHistory:
    def __init__(self, hold_seconds=HOLD):
        self.hold_seconds = hold_seconds
        self.state = 'unknown'
        self.candidate = None

    def update(self, observed, t, step, seen_occupied=False):
        if seen_occupied and self.candidate and self.candidate['state'] == 'empty':
            self.candidate = None
        if observed == 'unknown':
            if self.candidate and self.candidate['state'] == 'empty':
                self.candidate['last'] = None
            else:
                self.candidate = None
            return None
        if observed == self.state:
            self.candidate = None
            return None
        if not self.candidate or self.candidate['state'] != observed:
            self.candidate = dict(state=observed, start=t, last=t, seconds=0)
            return None
        candidate = self.candidate
        previous = candidate['last']
        candidate['last'] = t
        if previous is None:
            return None
        delta = t - previous
        if not 0 < delta <= 1.5 * step:
            if observed == 'occupied':
                self.candidate = dict(state=observed, start=t, last=t, seconds=0)
            return None
        candidate['seconds'] += delta
        initial = self.state == 'unknown'
        required = max(EMPTY, self.hold_seconds) if observed == 'empty' else 0 if initial else self.hold_seconds
        if candidate['seconds'] + 1e-6 < required:
            return None
        self.state = observed
        self.candidate = None
        return None if initial else candidate['start']


class CarryMotion:
    def __init__(self, rack, step, scale, on_machine):
        self.rack, self.step, self.scale, self.on_machine = rack, step, scale, on_machine
        self.settle = max(1, math.floor(3 / step + .5))
        self.items, self.events = {}, []

    def distance(self, point):
        return max(0, -cv2.pointPolygonTest(self.rack, point, True))

    def near(self, box):
        return self.distance(centre(box)) <= max(1.4 * size(box), 12 * self.scale)

    def resting(self, box, slot):
        return not self.on_machine(centre(box)) and (slot is not None or self.distance(centre(box)) <= 4 * self.scale)

    def moves(self, old, new):
        return math.dist(centre(old), centre(new)) >= max(5 * self.scale, .4 * min(size(old), size(new)))

    def update(self, key, box, slot, owner, covered, had_visible_owner, t):
        state = self.items.get(key)
        previous = state['last'] if state else None
        gap = previous is not None and t - previous[0] > 2.5 * self.step
        if state is None:
            state = self.items[key] = dict(held=False, rest=None, samples=0, carry=None, drop=None)
        current = (t, box, slot)
        state['last'] = current
        if gap:
            state.update(rest=None, samples=0, carry=None, drop=None)
        if owner is None and covered:
            # An overlapping person is not proof that a previous carry ended.
            state['drop'] = None
            return
        carry = state['carry']
        if owner is not None:
            state['drop'] = None
            person_box = owner['box']
            person_centre = centre(person_box)
            reach = self.distance((person_box[2], person_centre[1])) <= 45 * self.scale or \
                self.distance(person_centre) <= 75 * self.scale
            if not carry or carry['owner']['trackId'] != owner['trackId'] or t - carry['last'][0] > 1.5 * self.step:
                rest = state['rest']
                origin = rest if rest and t - rest[0] <= min(3 * self.step, self.step + 1) else None
                pickup = origin is not None and not state['held'] and had_visible_owner and reach and self.near(box) and \
                    not self.on_machine(centre(box)) and not self.on_machine(person_centre) and \
                    state['samples'] >= 2
                carry = state['carry'] = dict(owner=owner, first=current, origin=origin, hits=0,
                                              moved=False, pickup=pickup, outside=False)
            state['samples'] = 0
            state['held'] = True
            origin = carry['origin'] or carry['first']
            carry.update(owner=owner, last=current, hits=carry['hits'] + 1,
                         moved=carry['moved'] or self.moves(origin[1], box),
                         outside=carry['outside'] or not self.resting(box, slot))
            first = carry['first']
            if t - first[0] > 5:
                carry['pickup'] = False
            if carry['pickup'] and carry['hits'] >= 2 and carry['moved']:
                crossing = origin[2] is not None and slot != origin[2] and carry['origin'] is not None
                outward = self.distance(centre(box)) > self.distance(centre(first[1])) + max(3*self.scale, size(box)*.18)
                if crossing or (outward and not self.resting(box, slot)):
                    carry['pickup'] = False
                    self.emit('TAKE', first[0], t, owner, key, origin[2], origin[1], crossing)
            return
        if not self.resting(box, slot):
            state.update(samples=0, drop=None, carry=None, rest=None)
            return
        if state['drop'] is None and carry and t - carry['last'][0] <= 1.5 * self.step:
            person_box = carry['owner']['box']
            if not self.on_machine(centre(person_box)) and self.near(carry['last'][1]) and \
                    centre(box)[1] < person_box[3] - min(size(box), .13 * (person_box[3] - person_box[1])):
                state['drop'] = dict(first=current, last=current, eligible=carry['hits'] >= 2 and carry['outside'] and
                                     (carry['moved'] or self.moves(carry['last'][1], box)))
        drop = state['drop']
        if drop:
            if t - drop['last'][0] > 1.5 * self.step or self.moves(drop['first'][1], box):
                state.update(drop=None, carry=None)
            else:
                drop['last'] = current
                if t - drop['first'][0] + 1e-6 >= 3 and carry:
                    if drop['eligible']:
                        self.emit('RETURN', drop['first'][0], t, carry['owner'], key, slot, box,
                                  slot is not None and carry['last'][2] != slot)
                    state.update(drop=None, carry=None, held=False)
        rest = state['rest']
        state['samples'] = state['samples'] + 1 if rest and t - rest[0] <= 1.5 * self.step and not self.moves(rest[1], box) else 1
        if state['samples'] >= self.settle:
            state['held'] = False
        state['rest'] = current

    def emit(self, kind, t, confirmation, owner, key, slot, box, crossing):
        self.events.append(dict(kind=kind, t=t, confirmedAt=confirmation, trackId=owner['trackId'],
                                item=key, slot=slot, point=centre(box), crossing=crossing))


class RackCrossingReview:
    """Find moving weights crossing the rack edge when person/item tracks break.

    These are review cues only: a crossing alone cannot identify the carrier,
    the physical slot, or whether the weight stayed on the rack.
    """
    def __init__(self, rack, scale, start=0):
        self.rack, self.scale, self.start = rack, scale, start
        self.recent = deque()
        self.candidates = []
        self.start_cues = []
        self.departure_cues = []
        self.appearance_cues = []
        self.contacts = deque()
        self.sightings = deque()
        self.observations = defaultdict(list)
        self.by_time = defaultdict(list)

    def cell(self, point):
        return tuple(math.floor(value/(12*self.scale)) for value in point)

    def record_contacts(self, people, t):
        while self.contacts and t - self.contacts[0][0] > 5.75:
            self.contacts.popleft()
        for person in people:
            if person['weak'] or person['carrying']:
                continue
            left, top, right, bottom = person['box']
            y = top + .45 * (bottom - top)
            reach = [cv2.pointPolygonTest(self.rack, (x, y), True) for x in (left, right)]
            if max(reach) >= 15 * self.scale:
                body = cv2.pointPolygonTest(self.rack, ((left + right) / 2, y), True)
                self.contacts.append((t, person['trackId'], body))

    def observe_departures(self, detections, people, t, on_machine):
        # A review cue can use intermittent sightings. Scoring uses the more
        # restrictive equipment tracker and never consumes these associations.
        while self.sightings and t - self.sightings[0][0] > 2.25:
            self.sightings.popleft()
        for box, label, confidence in detections:
            if label != 'dumbbell' or confidence < .25:
                continue
            point = centre(box)
            distance = -cv2.pointPolygonTest(self.rack, point, True)
            if not 40 * self.scale <= distance <= 145 * self.scale or on_machine(point):
                continue
            covering = [person for person in people if inside(person['box'], point)]
            if (0 <= t - self.start <= 2 and 45 * self.scale < distance <= 100 * self.scale and
                    confidence >= .5 and any(not person['weak'] for person in covering)):
                self.start_cues.append(dict(kind='TAKE', t=t, confirmedAt=t, point=point,
                    strength=0, start_only=True))
            if len(covering) != 1 or covering[0]['weak']:
                continue
            owner = covering[0]
            tid = owner['trackId']
            left, top, right, bottom = owner['box']
            relative = ((point[0] - left) / max(right - left, 1), (point[1] - top) / max(bottom - top, 1))
            if not .3 <= relative[1] <= .95:
                continue
            body = cv2.pointPolygonTest(self.rack, ((left + right) / 2, top + .45 * (bottom - top)), True)
            if confidence >= .45:
                for first, person, previous_distance, previous_relative in self.sightings:
                    if person != tid or t - first < .19 or distance - previous_distance < 10 * self.scale or \
                            math.dist(relative, previous_relative) > .3:
                        continue
                    contacts = [(at, near) for at, contact_id, near in self.contacts if contact_id == tid
                                and .1 <= first - at <= 3.5 and near - body >= 35 * self.scale]
                    if len(contacts) < 2:
                        continue
                    contact, _ = max(contacts, key=lambda row: (row[1], row[0]))
                    self.departure_cues.append(dict(kind='TAKE', t=contact, confirmedAt=t, point=point,
                        strength=0, departure=True))
                    break
            self.sightings.append((t, tid, distance, relative))

    def fixed_across(self, point, start, end):
        x,y = self.cell(point)
        def seen(left, right):
            for dx in (-1, 0, 1):
                for dy in (-1, 0, 1):
                    rows = self.observations.get((x+dx, y+dy), ())
                    first = bisect_left(rows, left, key=itemgetter(0))
                    for i in range(first, len(rows)):
                        t, other = rows[i]
                        if t > right:
                            break
                        if math.dist(point, other) <= 12*self.scale:
                            return True
            return False
        return seen(start-2, start-.5) and seen(end+.5, end+2)

    def update(self, detections, t):
        while self.recent and t - self.recent[0][0] > 2:
            self.recent.popleft()
        for box, label, confidence in detections:
            if label != 'dumbbell' or confidence < .25:
                continue
            point = centre(box)
            signed = cv2.pointPolygonTest(self.rack, point, True)
            if not -180*self.scale <= signed <= 60*self.scale:
                continue
            self.observations[self.cell(point)].append((t,point))
            self.by_time[t].append(point)
            if 0 <= t-self.start <= 2 and -45*self.scale <= signed < 0 and confidence >= .45:
                self.start_cues.append(dict(kind='TAKE', t=t, confirmedAt=t, point=point,
                    strength=0, start_only=True))
            for old_t, old_point, old_signed, old_conf in self.recent:
                if old_signed * signed > 0 or min(confidence, old_conf) < .35:
                    continue
                gap = t - old_t
                movement = math.dist(point, old_point)
                change = signed - old_signed
                if not (.2 <= gap <= 2 and 35*self.scale <= movement <= 175*self.scale and
                        abs(change) >= 35*self.scale and 0 <= max(old_signed, signed) <= 60*self.scale):
                    continue
                self.candidates.append(dict(kind='TAKE' if change < 0 else 'RETURN',
                    t=old_t, confirmedAt=t, point=point, origin=old_point,
                    strength=min(confidence, old_conf)*abs(change)))
            self.recent.append((t, point, signed, confidence))

    def events(self, frames, confirmed, *, appearance_cues=()):
        selected = []
        candidates = [*self.candidates, *self.start_cues, *self.departure_cues,
                      *self.appearance_cues, *appearance_cues]
        for candidate in sorted(candidates, key=lambda row: -row['strength']):
            if 'origin' in candidate:
                origin, target = candidate['origin'], candidate['point']
                jump = math.dist(origin,target)
                # A closer continuation at either end contradicts this pairing:
                # two different carried weights can cross the polygon at once.
                if any(math.dist(origin,p) < .5*jump for p in self.by_time[candidate['confirmedAt']]) or \
                        any(math.dist(target,p) < .5*jump for p in self.by_time[candidate['t']]):
                    continue
                if any(self.fixed_across(point, candidate['t'], candidate['confirmedAt'])
                       for point in (origin, target)):
                    continue
            if any(abs(candidate['t']-event['t']) <= 3 and
                   math.dist(candidate['point'], event['point']) <= 250*self.scale
                   for event in selected):
                continue
            if any(abs(candidate['t']-event['t']) <= 3 and event['kind'] == candidate['kind']
                   for event in confirmed):
                continue
            selected.append(candidate)
        result = []
        for candidate in selected:
            at = candidate['t']
            index = bisect_left(frames, at, key=itemgetter('t'))
            if index and (index == len(frames) or at - frames[index-1]['t'] <= frames[index]['t'] - at):
                index -= 1
            occupied = frames[index]['slotsOccupied']
            kind = candidate['kind'].lower()
            if candidate.get('appearance'):
                note = 'The calibrated rack position changed. Review the source clip to identify the person and verify the interaction.'
                evidence = 'slot-appearance-only'
            elif candidate.get('departure'):
                note = 'Later dumbbell detections move away from a recent rack interaction. Review the source video to verify the pickup.'
                evidence = 'rack-departure-after-gap'
            elif candidate.get('start_only'):
                note = 'A dumbbell was visible just outside the rack at the analysis start. Review the source video to check where it came from.'
                evidence = 'clip-start-observation'
            else:
                note = f'Possible {kind}: a moving dumbbell crossed the rack edge. Person and physical slot are unverified; review the source video before recording an event.'
                evidence = 'rack-boundary-crossing'
            result.append(dict(t=candidate['t'], kind='INCONCLUSIVE', suggestedKind=candidate['kind'],
                confirmedAt=candidate['confirmedAt'], trackId=None, identity=None, slot=None,
                from_=occupied, to=occupied, durationSec=None, points=0, scored=False,
                confirmed=False, takeId=None, carryTime=None, label=f'Possible {kind} · review footage',
                note=note, evidence=evidence))
            result[-1]['from'] = result[-1].pop('from_')
        return sorted(result, key=lambda row: row['t'])


def identity_summary(label, ids, tracks, best):
    return dict(identity=label, trackIds=ids, frames=sum(tracks[i]['frames'] for i in ids),
                firstT=min(tracks[i]['firstT'] for i in ids), lastT=max(tracks[i]['lastT'] for i in ids),
                carryingFrames=sum(tracks[i]['carryingFrames'] for i in ids),
                score=sum(tracks[i]['score'] for i in ids), bestCosine=best)


def identities_for(tracks, galleries, peers, session_views=None, stats=None, events=()):
    """Legacy offline grouping for replays without live session assignments."""
    groups = {tid: {tid} for tid in tracks}
    roots = {tid: tid for tid in tracks}
    matches = []
    long_matches = set()
    actors = {e['trackId'] for e in events if e.get('confirmed') and e.get('trackId') is not None}
    event_links = session_views.event_links(events, peers, stats) if session_views else {}
    for (a, b), similarity in event_links.items():
        if a in tracks and b in tracks:
            matches.append((-similarity, a, b))
    gallery_items = list(galleries.items())
    for i, (a, ga) in enumerate(gallery_items):
        for b, gb in gallery_items[i+1:]:
            gap = max(tracks[a]['firstT'], tracks[b]['firstT']) - min(tracks[a]['lastT'], tracks[b]['lastT'])
            if b in peers[a] or gap < 0 or (a in actors and b in actors):
                continue
            if gap > 60:
                if session_views is None:
                    continue
                similarity = session_views.similarity(a, b)
                # Keep near misses as competitors, never as accepted links.
                if similarity >= SessionViews.MIN_MATCH - SessionViews.MARGIN:
                    matches.append((-similarity, a, b))
                    long_matches.add((a, b))
            else:
                similarity = max(float(np.dot(x[1], y[1])) for x in ga for y in gb)
                if similarity >= REID_THRESHOLD:
                    matches.append((-similarity, a, b))
    neighbors = defaultdict(list)
    for value, a, b in matches:
        neighbors[a].append((-value, b))
        neighbors[b].append((-value, a))
    for negative_similarity, a, b in sorted(matches):
        # Do not force a post-run identity when another eligible track is an
        # equally plausible appearance match for either endpoint.
        alternatives = [similarity for endpoint, partner in ((a,b),(b,a))
                        for similarity, other in neighbors[endpoint] if other != partner]
        event_match = (a, b) in event_links
        distant = (a, b) in long_matches
        if distant and -negative_similarity < SessionViews.MIN_MATCH:
            continue
        margin = SessionViews.MARGIN if distant else .04
        if not event_match and alternatives and max(alternatives) >= -negative_similarity - margin:
            continue
        ra, rb = roots[a], roots[b]
        if ra == rb or any(peers[x] & groups[rb] for x in groups[ra]):
            continue
        # A non-event fragment must never bridge two different event actors.
        if not event_match and groups[ra] & actors and groups[rb] & actors:
            continue
        if event_match and stats is not None:
            stats['eventIdentityLinks'] = stats.get('eventIdentityLinks', 0) + 1
        if distant and stats is not None:
            stats['sessionLinks'] = stats.get('sessionLinks', 0) + 1
        moved = groups.pop(rb)
        groups[ra].update(moved)
        for member in moved:
            roots[member] = ra
    identities, labels = [], {}
    for members in sorted(groups.values(), key=lambda ids: (min(tracks[i]['firstT'] for i in ids), min(ids))):
        ids = sorted(members)
        frames = sum(tracks[i]['frames'] for i in ids)
        if len(ids) == 1 and frames < 20:
            continue
        label = f'P{len(identities)+1}'
        best = max((-s for s, a, b in matches if a in members and b in members), default=None)
        identities.append(identity_summary(label, ids, tracks, best))
        labels.update((i, label) for i in ids)
    return identities, labels


def event_windows(event, events, duration, grace):
    start = event['t']
    if event['kind'] == 'INCONCLUSIVE':
        return [dict(start=max(0, start-5), end=min(duration, start+10))]

    def interaction_end(action):
        end = action['t'] + 10
        if 'referenceBox' in action:
            end = max(end, action['confirmedAt'])
        return end

    # A RETURN has its own evidence clip, beginning at the placement. The TAKE
    # clip can still show the pickup/holding period and its later outcome.
    if event['kind'] == 'RETURN':
        approach = event.get('interactionStart')
        return [dict(start=max(0, approach-1) if approach is not None else start,
                     end=min(duration, interaction_end(event)))]
    take = next(e for e in events if e['kind'] == 'TAKE' and e['takeId'] == event['takeId'])
    related_return = next((e for e in events if e['kind'] == 'RETURN' and e['takeId'] == take['takeId']), None)
    outcome = related_return if event['kind'] == 'TAKE' else None
    t = take['t']
    approach = take.get('interactionStart')
    windows = [(approach-1 if approach is not None else t,
                min(interaction_end(take), outcome['t'] if outcome else duration))]
    if outcome:
        approach = outcome.get('interactionStart')
        windows.append((approach-1 if approach is not None else outcome['t'], interaction_end(outcome)))
    elif t + grace <= duration:
        windows.append((t+grace, t+grace+10))
    else:
        # The clip ends before grace expires. Show its final ten seconds as
        # open-take evidence without claiming that MISSING was adjudicated.
        windows.append((max(t+10, duration-10), duration))
    result = []
    for a, b in windows:
        a, b = max(0, a), min(duration, b)
        if b <= a:
            continue
        if result and a <= result[-1]['end']:
            result[-1]['start'] = min(result[-1]['start'], a)
            result[-1]['end'] = max(result[-1]['end'], b)
        else:
            result.append(dict(start=a, end=b))
    return result


def align_slot_evidence(transitions, flips, boxes):
    """Associate motion with one independently held physical slot change."""
    if not transitions or not flips:
        return [dict(row) for row in transitions]
    vacancy, open_slots, closed_at = {}, {}, {}
    ordered = sorted(enumerate(flips), key=lambda row: row[1][1])
    flip_times = [flip[1] for _, flip in ordered]
    for index, (slot, t, kind) in ordered:
        if kind == 'TAKE':
            open_slots[slot] = index
            vacancy[index] = index
        elif slot in open_slots:
            take = open_slots.pop(slot)
            vacancy[index] = take
            closed_at[take] = t

    by_motion, by_flip = defaultdict(list), defaultdict(list)
    for index, transition in enumerate(transitions):
        x, y = transition['point']
        low = bisect_left(flip_times, transition['t'] - 5)
        high = bisect_right(flip_times, transition['t'] + 5)
        for i, (slot, t, kind) in ordered[low:high]:
            if kind != transition['kind'] or abs(t - transition['t']) > 5:
                continue
            if transition['slot'] is not None and transition['slot'] != slot:
                continue
            left, top, right, bottom = boxes[slot]
            margin = min(right - left, bottom - top) * .5
            if left - margin <= x <= right + margin and top - margin <= y <= bottom + margin:
                by_motion[index].append(i)
                by_flip[i].append(index)
    result = []
    for index, transition in enumerate(transitions):
        motion = dict(transition)
        candidates = by_motion[index]
        if len(candidates) == 1 and len(by_flip[candidates[0]]) == 1:
            i = candidates[0]
            motion['slot'] = flips[i][0]
            if i in vacancy:
                motion['vacancy'] = vacancy[i]
                if vacancy[i] in closed_at:
                    motion['vacancyClosedAt'] = closed_at[vacancy[i]]
        result.append(motion)
    return result


def live_event_key(*parts):
    return blake2s(repr(parts).encode(), digest_size=12).hexdigest()


def score(transitions, frames, tracks, grace):
    events, active, expired = [], [], []
    if not transitions:
        return []
    frame_time = itemgetter('t')
    last_pickup = {}
    take_seq = 0
    seen_transitions = set()
    unmatched_reviews = {}

    def expire(t, *, end=False):
        for take in active[:]:
            deadline = take['t'] + grace
            if deadline > t or (deadline == t and not end):
                continue
            active.remove(take)
            expired.append(take)
            take['event']['holderTrackId'] = None
            slot = take['slot']
            index = bisect_left(frames, deadline, key=frame_time)
            observed = index < len(frames) and frames[index]['t'] <= deadline + 2
            slots = frames[index].get('slotObservations') if observed else None
            # A missed detection or an uncalibrated rack cannot prove a
            # penalty. Check the same verified vacancy at the grace deadline.
            empty = (take.get('vacancy') is not None and slots is not None and slot is not None
                     and 0 <= slot < len(slots) and slots[slot] == 'empty')
            still_open = take.get('vacancyClosedAt', math.inf) > frames[index]['t'] if observed else False
            if empty and still_open and take['trackId'] is not None:
                tracks[take['trackId']]['score'] -= 1
                events.append(dict(take['event'], kind='MISSING', t=deadline, confirmedAt=frames[index]['t'],
                    liveKey=live_event_key('MISSING', take['event']['liveKey'], deadline),
                    label='Not returned · grace expired', durationSec=grace, points=-1, scored=True,
                    note='The pickup slot was still visibly empty when grace expired. A verified late return can still be linked.'))

    for transition in sorted(transitions, key=lambda item: (item['t'], item['kind'] != 'RETURN')):
        t, tid, slot = transition['t'], transition['trackId'], transition['slot']
        key = (transition['kind'], t, tid, transition['item'], transition.get('referenceId'))
        if key in seen_transitions:
            continue
        seen_transitions.add(key)
        expire(t)
        ix = max(0, bisect_right(frames, t, key=frame_time)-1)
        slot_label = f'slot {slot+1}' if slot is not None else 'slot unknown'
        evidence = transition.get('evidence') or ('carrying-and-slot-crossing' if transition['crossing'] else 'carrying')
        event = dict(t=t, kind=transition['kind'], confirmedAt=transition['confirmedAt'], trackId=tid, slot=slot,
                     carryTime=t, takeId=None, durationSec=None, points=0, scored=False, confirmed=True,
                     evidence=evidence)
        if evidence == 'slot-appearance-and-wrist':
            event['liveKey'] = live_event_key(transition['kind'], t, transition['referenceId'])
        else:
            event['liveKey'] = live_event_key(transition['kind'], t, tid, transition['item'])
        if 'referenceBox' in transition:
            slot_label = 'calibrated rack pair' if transition.get('referencePockets', 1) == 2 else 'calibrated rack position'
            event.update(referenceBox=transition['referenceBox'], interactionStart=transition['interactionStart'],
                         referenceId=transition.get('referenceId'), referencePockets=transition.get('referencePockets', 1))
        if evidence == 'slot-appearance-and-wrist':
            event['carryTime'] = None
        event.update({'from': frames[max(0, ix-1)]['slotsOccupied'], 'to': frames[ix]['slotsOccupied']})
        if transition['kind'] == 'TAKE':
            take_seq += 1
            previous = last_pickup.get(tid) if tid is not None else None
            group = previous[1] if previous and t-previous[0] <= 1 else take_seq
            if group == take_seq and tid is not None:
                last_pickup[tid] = (t, group)
            note = ('A wrist reached the rack position before it became visibly empty.'
                    if evidence == 'slot-appearance-and-wrist' else f'Track {tid} began carrying equipment at the rack.')
            event.update(takeId=take_seq, pickupGroup=group, holderTrackId=tid, label=f'Take · {slot_label}', note=note)
            active.append(dict(transition, event=event))
        else:
            open_takes = active + expired
            item = transition['item']
            vacancy = transition.get('vacancy')
            items = [take for take in open_takes if item is not None and item == take['item']]
            slots = [take for take in open_takes if vacancy is not None and vacancy == take.get('vacancy')]
            candidates = {take['event']['takeId']: take for take in items + slots}
            take = next(iter(candidates.values())) if len(candidates) == 1 else None
            event['label'] = f'Return · {slot_label}'
            if take:
                take['event']['holderTrackId'] = None
                (active if take in active else expired).remove(take)
                if tid is not None:
                    tracks[tid]['score'] += 1
                match = 'continuous item track' if items else 'verified slot vacancy'
                event.update(takeId=take['event']['takeId'], durationSec=math.floor(t-take['t']+.5), points=1,
                             scored=True, note=f"Rack placement linked to take #{take['event']['takeId']} by {match}.")
            else:
                event['note'] = ('Rack placement has conflicting pickup evidence. Review the source footage before awarding points.'
                    if candidates else 'Rack placement has no continuous item track or verified vacancy linking it to a pickup.')
                # Simultaneous unknown-slot observations for one carrier are one
                # review incident, not several claims of verified returns. Keep
                # every item observation for audit; do not infer a quantity.
                if slot is None:
                    review_key = (t, tid, transition.get('referenceId'))
                    observation = dict(item=transition['item'], point=transition.get('point'),
                                       confirmedAt=transition['confirmedAt'])
                    if review_key in unmatched_reviews:
                        unmatched_reviews[review_key]['observations'].append(observation)
                        continue
                    event['observations'] = [observation]
                    unmatched_reviews[review_key] = event
        events.append(event)
    expire(frames[-1]['t'], end=True)
    penalized = {event['takeId'] for event in events if event['kind'] == 'MISSING'}
    for take in active + expired:
        if take['event']['takeId'] in penalized:
            continue
        elapsed = frames[-1]['t'] - take['t']
        events.append(dict(take['event'], kind='PENDING', label='Take still open',
            durationSec=math.floor(elapsed+.5), note='Grace expired with insufficient vacancy evidence for a penalty.'
            if elapsed >= grace else 'The take remains open at the end of the clip.'))
    return sorted(events, key=lambda event: event['t'])


def _shutdown_subprocess(process, *, close_stdout=False):
    if process is None:
        return
    if close_stdout and process.stdout is not None:
        try:
            process.stdout.close()
        except OSError:
            pass
    if process.poll() is not None:
        return
    process.terminate()
    try:
        process.wait(timeout=2)
    except subprocess.TimeoutExpired:
        process.kill()
        process.wait()


def encode_evidence(source, windows, destination, check_cancel):
    command = ['ffmpeg', '-nostdin', '-v', 'error', '-n', '-filter_threads', '1']
    for window in windows:
        command += ['-threads', '2', *INPUT, '-ss', str(window['start']), '-t',
                    str(window['end']-window['start']), '-i', str(source)]
    filt = "fps=20,scale=w='min(960,iw)':h=-2,setsar=1,setpts=PTS-STARTPTS"
    if len(windows) == 1:
        command += ['-map', '0:v:0', '-vf', filt]
    else:
        parts = [f'[{i}:v]{filt}[v{i}]' for i in range(len(windows))]
        parts.append(''.join(f'[v{i}]' for i in range(len(windows))) + f'concat=n={len(windows)}:v=1:a=0[v]')
        command += ['-filter_complex_threads', '1', '-filter_complex', ';'.join(parts), '-map', '[v]']
    command += ['-an', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-pix_fmt', 'yuv420p',
                '-movflags', '+faststart', '-threads', '2', str(destination)]
    duration = sum(window['end'] - window['start'] for window in windows)
    deadline = time.monotonic() + max(180, 4 * duration)
    with TemporaryFile() as errors:
        process = subprocess.Popen(command, stderr=errors)
        try:
            while True:
                check_cancel()
                if time.monotonic() >= deadline:
                    raise RuntimeError('FFmpeg timed out while creating the event clip.')
                try:
                    code = process.wait(timeout=.25)
                except subprocess.TimeoutExpired:
                    continue
                if code:
                    errors.seek(max(0, errors.tell() - 2000))
                    detail = errors.read().decode(errors='replace').strip()
                    raise RuntimeError(f'FFmpeg could not create the event clip (exit {code}): {detail}')
                break
        finally:
            _shutdown_subprocess(process)


class VideoAnalysis:
    def __init__(self, config, width, height, member_recognition=None, *, identity_session=None):
        self.config, self.width, self.height = config, width, height
        self.step = 1 / config.sampleFps
        self.subsamples = max(1, math.ceil(3 / config.sampleFps)) if not config.equipmentOnly else 1
        self.nearby = False
        self.approach_until = self.interaction_until = -math.inf
        self.visible_since = {}
        self.overlap_pairs = set()
        self.last_inputs = {}
        self.adaptive_counts = Counter()
        self.polys = {key: self.polygon(config.zones.get(key, default)) for key, default in
                      [('rackMain', RACK_MAIN), ('rackCenter', RACK_CENTER), ('mirror', MIRROR)]}
        self.machines = [self.polygon(zone['points']) for zone in config.zones.get('machines', [])]
        self.appearance = None
        self.appearance_reads = {}
        self.appearance_progress = {}
        self.appearance_step = self.step
        self.appearance_view = cam04_view(width, height)
        if (config.cam04SlotAppearance and not config.equipmentOnly and not config.slotBoxes
                and not config.skipUnchanged and self.appearance_view is not None):
            reference = cam04_reference()
            positions = []
            for position in reference['positions']:
                point = centre(self.appearance_view.box(position['box']))
                if (position['view'] == self.appearance_view.kind and self.contains('rackMain', point)
                        and not self.on_machine(point)):
                    positions.append(position)
            if positions:
                self.appearance = dict(reference, positions=positions)
                self.appearance_reads = {position['id']: [] for position in positions}
        self.equipment_zones = [(zone['id'], np.asarray(zone['points'], np.float32)) for zone in config.equipmentZones]
        self.boxes = [tuple(value * (width if i % 2 == 0 else height) for i, value in enumerate(box))
                      for box in config.slotBoxes or []]
        self.history = [SlotHistory(config.holdSeconds) for _ in self.boxes]
        self.machine_behind = [any(cv2.intersectConvexConvex(np.asarray([(x0,y0),(x1,y0),(x1,y1),(x0,y1)], np.float32),
            cv2.convexHull(poly))[0] > 0 for poly in self.machines) for x0,y0,x1,y1 in self.boxes]
        self.persistence = RackPersistence(self.step)
        self.equipment = EquipmentTracks(self.step)
        self.ownership = CarryOwnership(self.step, width/2560)
        self.motion = CarryMotion(self.polys['rackMain'], self.step, width/2560, self.on_machine)
        self.crossing_review = RackCrossingReview(self.polys['rackMain'], width/2560, config.start)
        self.tracker = None if config.equipmentOnly else RetainedBoTSORT(SimpleNamespace(
            track_buffer=60, track_high_thresh=PERSON_CONF, track_low_thresh=.1, new_track_thresh=PERSON_CONF,
            match_thresh=.75, fuse_score=True, gmc_method='sparseOptFlow', proximity_thresh=.45,
            appearance_thresh=.65, with_reid=True, model='auto'), config.sampleFps * self.subsamples,
            timestamp_retention=config.uses_native_frames)
        self.baseline = [False if self.boxes else True] * FULL
        self.projection_initialized = bool(self.boxes)
        self.pending = [0] * FULL
        self.agree = [0] * FULL
        self.last_raw = ['unknown'] * FULL if self.boxes else None
        self.raw_changes = self.confirmed = 0
        self.flips = []
        self.frames, self.tracks, self.last_visible = [], {}, {}
        self.matcher = SessionMatcher(identity_session)
        self.previous_crops = {}
        self.dedupe = self.held = 0
        self.smooth = deque(maxlen=5)
        self.level = None
        self.level_hits = self.level_agree = 0
        self.previous_detections, self.signature = None, None
        self.skipped = self.consecutive_skips = 0
        self.display = []
        self.person_probes = 0
        self.member_recognition = member_recognition
        self.person_recovery_until = -math.inf
        self.person_recovery_calls = 0
        self.person_recovery_added = 0
        self.stage_seconds = Counter()
        self.recent_people = {}
        self.handoff_examples = []
        self.tracking_stats = Counter(personUpdates=0, assignedBoxes=0, weakBoxes=0,
                                      suppressedParts=0, equipmentPasses=0, appearanceCrops=0)

    def polygon(self, points):
        return np.asarray([(x*self.width/2560, y*self.height/1440) for x,y in points], np.float32)

    def contains(self, zone, point):
        return cv2.pointPolygonTest(self.polys[zone], point, False) >= 0

    def on_machine(self, point):
        return any(cv2.pointPolygonTest(poly, point, False) >= 0 for poly in self.machines)

    def slot(self, box):
        x, y = centre(box)
        return next((i for i, (l,t,r,b) in enumerate(self.boxes) if l<=x<r and t<=y<b), None)

    def projection(self, boxes):
        result = [False] * FULL
        dx, dy = 300*self.width/2560, -930*self.height/1440
        ax, ay = 1740*self.width/2560, 1420*self.height/1440
        for box in boxes:
            x, y = centre(box)
            if not self.contains('rackMain', (x,y)):
                continue
            p = ((x-ax)*dx+(y-ay)*dy)/(dx*dx+dy*dy)
            for i in range(FULL):
                if RAIL_EDGES[i] <= p < RAIL_EDGES[i+1]:
                    result[i] = True
                    break
        return result

    def visible_empty(self, rgb, index):
        refs = self.config.emptyReferences
        if refs is None or refs[index] is None or self.machine_behind[index]:
            return False
        x0,y0,x1,y1 = self.boxes[index]
        # Inverse transform samples the same crop centres as canvas scaling.
        matrix = np.asarray([[(x1-x0)/12, 0, x0+(x1-x0)/24-.5], [0,(y1-y0)/12,y0+(y1-y0)/24-.5]])
        patch = cv2.warpAffine(rgb, matrix, (12,12), flags=cv2.INTER_LINEAR | cv2.WARP_INVERSE_MAP,
                               borderMode=cv2.BORDER_REPLICATE)
        return bool(np.max(np.abs(patch.ravel().astype(np.int16)-refs[index])) <= 12)

    def slots(self, rgb, equipment, people, latest, stale, t, reused):
        matches, observations = {}, None
        step = self.step
        if self.boxes:
            foreground = [box for box, _, _ in equipment if self.on_machine(centre(box))]
            supported = {self.slot(box) for box in latest}
            retained = {self.slot(box) for box in stale}
            observations = []
            for i, cell in enumerate(self.boxes):
                raw, visible = 'unknown', False
                if not reused and not any(intersection(cell, f) > 0 for f in foreground):
                    detections = [d for d in equipment if self.slot(d[0]) == i]
                    if detections:
                        d = max(detections, key=lambda item: item[2])
                        matches[d] = i
                        visible = True
                        if i in supported or d[1] != 'dumbbell':
                            raw = 'occupied'
                    elif i not in retained and not any(intersection(cell, p[0]) for p in people) and not any(
                            intersection(cell, d[0]) >= .45 * area(cell) for d in equipment):
                        if self.visible_empty(rgb, i):
                            raw = 'empty'
                if raw != 'unknown':
                    self.raw_changes += self.last_raw[i] not in ('unknown', raw)
                    self.last_raw[i] = raw
                flip = self.history[i].update(raw, t, step, visible)
                if flip is not None:
                    self.flips.append((i, flip, 'TAKE' if raw == 'empty' else 'RETURN'))
                    self.confirmed += 1
                self.baseline[i] = self.history[i].state == 'occupied'
                self.pending[i] = self.history[i].state != 'unknown' and bool(self.history[i].candidate)
                observations.append('unknown' if self.history[i].state == 'unknown' else raw)
        elif not reused and self.persistence.samples >= 3:
            current = self.projection([d[0] for d in equipment if d[1] == 'dumbbell'])
            filtered = self.persistence.projection(self.projection(latest + stale))
            if not self.projection_initialized:
                # Projection bins have no physical empty reference. Establish
                # their first stable observation without calling it 32 changes.
                self.baseline = list(filtered)
                self.last_raw = list(filtered)
                self.projection_initialized = True
                return matches, observations
            self.raw_changes += sum(a != b for a, b in zip(self.last_raw, filtered)) if self.last_raw else 0
            self.last_raw = filtered
            for i, occupied in enumerate(filtered):
                if current[i] and self.baseline[i]:
                    self.pending[i] = self.agree[i] = 0
                    continue
                if current[i] != occupied:
                    continue
                if occupied == self.baseline[i]:
                    self.agree[i] += 1
                    if self.agree[i] >= 2:
                        self.pending[i] = self.agree[i] = 0
                else:
                    self.agree[i] = 0
                    self.pending[i] += 1
                    if self.pending[i] >= max(1, math.floor(self.config.holdSeconds / step + .5)):
                        self.pending[i] = 0
                        self.baseline[i] = occupied
                        self.confirmed += 1
        return matches, observations

    def tracking_rate(self, t):
        if t <= self.interaction_until:
            return 20
        return 10 if t <= self.approach_until else 5

    def update_tracking_rate(self, people, t):
        boxes = {p['trackId']: p['box'] for p in people}
        # A short-lived false detection must not keep the entire camera at
        # maximum rate. Boost for established losses and changing overlaps.
        lost = any(t - since >= .4 for tid, since in self.visible_since.items() if tid not in boxes)
        self.visible_since = {tid: self.visible_since.get(tid, t) for tid in boxes}
        pairs = {(a, b) for a in boxes for b in boxes if a < b and iou(boxes[a], boxes[b]) >= .25}
        if lost or pairs != self.overlap_pairs:
            self.interaction_until = t + 2
        self.overlap_pairs = pairs

    def record_handoffs(self, people, t):
        """Flag spatial handoffs for review without influencing association or scores."""
        current = {person['trackId']: person['box'] for person in people}
        recent = {tid: entry for tid, entry in self.recent_people.items() if t - entry[0] <= .5 + 1e-6}
        missing = set(recent) - current.keys()
        for tid in sorted(current):
            if not missing:
                break
            # A competing torso ID can already be present on the last frame
            # before expanding to cover the disappearing person's whole body.
            matches = []
            for old in missing:
                last_t, body = recent[old]
                if tid in recent:
                    seen, part = recent[tid]
                    if seen != last_t or not upper_body_crop(part, body):
                        continue
                overlap = iou(body, current[tid])
                if overlap >= .7 or (overlap >= .25 and lateral_step(body, current[tid])):
                    matches.append(old)
            if len(matches) != 1:
                continue
            old = matches[0]
            if any(other != tid and iou(recent[old][1], box) >= .5 for other, box in current.items()):
                continue
            self.tracking_stats['possibleHandoffs'] += 1
            if len(self.handoff_examples) < 20:
                self.handoff_examples.append(dict(t=round(t, 3), previousId=old, nextId=tid))
            missing.remove(old)
            del recent[old]
        recent.update({tid: (t, box) for tid, box in current.items()})
        self.recent_people = recent

    def people(self, rgb, detections, t, record=True):
        started = time.perf_counter()
        bgr = cv2.cvtColor(rgb, cv2.COLOR_RGB2BGR)
        features = []
        crops = {}
        for box, _, confidence in detections:
            if confidence < PERSON_CONF:
                features.append(None)
                continue
            x0, y0, x1, y1 = box
            key = (int(x0), int(y0), max(int(x0)+1, round(x1)), max(int(y0)+1, round(y1)))
            left, top, right, bottom = key
            crop = rgb[top:bottom, left:right]
            previous = self.previous_crops.get(key)
            if previous is not None and np.array_equal(previous[0], crop):
                feature = previous[1]
                self.tracking_stats['appearanceCacheHits'] += 1
            else:
                feature = embedding(rgb, box)
            crops[key] = (crop.copy() if crop.flags.writeable else crop, feature)
            features.append(feature)
        self.previous_crops = crops
        association = time.perf_counter()
        self.stage_seconds['appearanceAndColor'] += association - started
        array = np.asarray([(*d[0], d[2], 0) for d in detections], np.float32).reshape(-1,6)
        # BoT-SORT consumes embeddings only for the high-confidence association pass.
        vectors = np.empty(len(features), dtype=object)
        vectors[:] = features
        tracked = self.tracker.update(Boxes(array, rgb.shape[:2]), img=bgr, feats=vectors, timestamp=t)
        self.stage_seconds['association'] += time.perf_counter() - association
        self.tracking_stats['unassignedBoxes'] += len(detections) - len(tracked)
        self.tracking_stats['personUpdates'] += 1
        self.tracking_stats['appearanceCrops'] += sum(feature is not None for feature in features)
        self.tracking_stats['assignedBoxes'] += len(tracked)
        collecting = time.perf_counter()
        people = []
        observed = set()
        for row in tracked:
            tid, index = int(row[4]), int(row[-1])
            box, _, confidence = detections[index]
            if confidence < PERSON_CONF:
                self.tracking_stats['weakBoxes'] += 1
            cx, cy = centre(box)
            people.append(dict(trackId=tid, box=box, cx=cx, cy=cy, conf=confidence, weak=confidence<PERSON_CONF, carrying=False))
            if not record:
                continue
            summary = self.tracks.setdefault(tid, dict(trackId=tid, frames=0, firstT=t, lastT=t,
                                                        carryingFrames=0, score=0, mirrorExcluded=0))
            summary['frames'] += 1
            summary['lastT'] = t
            if features[index] is not None:
                x0, y0, x1, y1 = map(int, box)
                if self.matcher.observe(tid, t, box, confidence, features[index], rgb[y0:y1, x0:x1]):
                    observed.add(tid)
        retired = self.matcher.update(people, t, observed)
        if retired:
            self.tracker.retire_lost(retired)
        if record:
            for person in people:
                self.tracks[person['trackId']]['identity'] = person['identity']
        self.stage_seconds['sessionViews'] += time.perf_counter() - collecting
        if self.config.adaptiveTracking:
            self.update_tracking_rate(people, t)
        self.record_handoffs(people, t)
        return people

    def detector_observations(self, index, rgb, prepared, threshold, labels):
        # Repeated pictures can be byte-identical in camera screen recordings.
        # Only cache the raw detector output. Association and evidence still
        # run on every scheduled timestamp, including repeated pictures.
        cached = self.last_inputs.get(index)
        if cached is not None and np.array_equal(cached[0], prepared[0]):
            self.tracking_stats['identicalInputHits'] += 1
            return cached[1]
        model = session(index)
        cache = getattr(model, 'equipment_cache', None) if index == 0 else None
        observations = None
        if cache is not None:
            key = (rgb.shape[:2], prepared[1:], threshold, tuple(labels), sha256(prepared[0]).digest())
            hit = cache.get(key)
            if hit is not None:
                observations = list(hit)
                self.tracking_stats['equipmentCacheHits'] += 1
        if observations is None:
            if index == 0:
                self.tracking_stats['equipmentPasses'] += 1
            observations = detect(model, rgb, prepared, threshold, labels, person=index == 1)
            if cache is not None and len(observations) <= 128:
                cache[key] = tuple(observations)
                if len(cache) > 4096:
                    cache.popitem(last=False)
        self.last_inputs[index] = (prepared[0], observations)
        return observations

    def primary_people(self, rgb, prepared):
        started = time.perf_counter()
        primary = [d for d in self.detector_observations(1, rgb, prepared, .18, ['person'])
                   if not self.contains('mirror', centre(d[0]))]
        self.stage_seconds['primaryPersonDetection'] += time.perf_counter() - started
        active = [track.xyxy for track in self.tracker.tracked_stracks if track.is_activated]
        filtered = suppress_partial_people(primary, active)
        self.tracking_stats['suppressedParts'] += len(primary) - len(filtered)
        return filtered

    def person_detections(self, rgb, prepared, t, primary=None):
        if primary is None:
            primary = self.primary_people(rgb, prepared)
        if not self.config.personRecovery:
            return primary
        rack = self.polys['rackMain']
        left, top = np.min(rack, axis=0)
        right, bottom = np.max(rack, axis=0)
        margin = 110 * self.width / 2560
        def near_rack(box):
            x, y = centre(box)
            return left-margin <= x <= right+margin and top-margin <= y <= min(bottom, 950*self.height/1440)
        recent_interaction = any(0 <= t - candidate['confirmedAt'] <= 5
            for candidate in self.crossing_review.candidates[-20:])
        if recent_interaction and any(confidence < PERSON_CONF and near_rack(box)
                                      for box, _, confidence in primary):
            self.person_recovery_until = t + 2
        if t > self.person_recovery_until:
            return primary
        recovered = [d for d in detect(session(3), rgb, prepared, .3, ['person'], person=True)
                     if near_rack(d[0]) and not self.contains('mirror', centre(d[0]))]
        self.person_recovery_calls += 1
        merged = merge_person_detections(primary, recovered)
        self.person_recovery_added += len(merged) - len(primary)
        return merged

    def intermediate(self, rgb, t, predictions=None):
        if self.appearance is not None:
            self.appearance_step = self.step / self.subsamples
            self.read_appearance(rgb, t)
        if self.nearby and not self.config.skipUnchanged:
            equipment = predictions[1] if predictions is not None else self.equipment_detections(rgb, prepare(rgb))
            self.crossing_review.update(equipment, t)
        probe_person = self.nearby and (self.config.personDetail or
                       (self.config.personRecovery and t <= self.person_recovery_until))
        if probe_person or self.config.uses_native_frames:
            prepared, primary = (predictions[0], predictions[2]) if predictions is not None else (prepare(rgb), None)
            if primary is None:
                primary = self.primary_people(rgb, prepared)
            self.person_probes += 1
            detections = self.person_detections(rgb, prepared, t, primary) if probe_person else primary
            return self.people(rgb, detections, t, record=False)
        self.tracker.frame_id += 1

    def display_boxes(self, equipment, t, reused):
        next_items, used = [], set()
        for box, label, confidence in (() if reused else equipment):
            matches = [(iou(box, row['raw']), index, row) for index, row in enumerate(self.display)
                       if index not in used and row['label'] == label and t - row['observedAt'] <= 2]
            match = max(matches, key=lambda candidate: candidate[0], default=None)
            shape, stationary = box, False
            if match and match[0] >= .55:
                _, index, previous = match
                used.add(index)
                stationary = math.dist(centre(box), centre(previous['raw'])) <= size(box)*.2
                if stationary:
                    shape = tuple(old+.4*(now-old) for now,old in zip(box,previous['shape']))
            next_items.append(dict(raw=box, shape=shape, label=label, confidence=confidence,
                                   observedAt=t, stale=False, stationary=stationary))
        for index,row in enumerate(self.display):
            if index not in used and row['stationary'] and t-row['observedAt']<=2 and not any(
                    other['label']==row['label'] and iou(other['raw'],row['raw'])>.3 for other in next_items):
                next_items.append(dict(row,stale=True))
        self.display = next_items
        return [dict(det=box_json(row['shape'],row['label'],row['confidence']), observedAt=row['observedAt'],
                     stale=row['stale']) for row in next_items]

    def read_appearance(self, rgb, t):
        registered = registered_cam04(rgb, self.appearance, self.appearance_view)
        for position in self.appearance['positions']:
            reading = read_cam04_position(rgb, position, self.appearance_view) if registered else 'unknown'
            self.appearance_reads[position['id']].append((t, reading))

    def equipment_detections(self, rgb, prepared):
        started = time.perf_counter()
        equipment = self.detector_observations(0, rgb, prepared, self.config.confidence,
                                               ['dumbbell','weight_plate','barbell'])
        self.stage_seconds['equipmentDetection'] += time.perf_counter() - started
        return equipment

    def predictions(self, rgb, *, include_equipment=True):
        prepared = prepare(rgb)
        equipment = self.equipment_detections(rgb, prepared) if include_equipment else None
        primary = None if self.config.equipmentOnly else self.primary_people(rgb, prepared)
        return prepared, equipment, primary

    def sample(self, rgb, t, predictions=None):
        if self.appearance is not None:
            self.read_appearance(rgb, t)
        reused, prepared, primary = False, None, None
        if self.config.skipUnchanged:
            small = cv2.resize(rgb, (160,90)).astype(np.int16)
            sig = (small.astype(np.int32) @ [77,150,29]) >> 8
            # NumPy comparisons return np.bool_, which FastAPI cannot encode in progress JSON.
            reused = bool(self.signature is not None and self.consecutive_skips < 8
                          and np.mean(np.abs(sig-self.signature)>24) < .01)
            if not reused:
                self.signature = sig
        if reused:
            self.skipped += 1
            self.consecutive_skips += 1
            all_dets = self.previous_detections
        else:
            self.consecutive_skips = 0
            if predictions is None:
                prepared = prepare(rgb)
                all_dets = self.equipment_detections(rgb, prepared)
            else:
                prepared, all_dets, primary = predictions
            self.previous_detections = all_dets
        plates = [box_json(*d) for d in all_dets if d[1] == 'weight_plate']
        if self.config.equipmentOnly:
            counts = dict.fromkeys((key for key, _ in self.equipment_zones), 0)
            unassigned = 0
            for box, label, _ in all_dets:
                if label != 'weight_plate':
                    continue
                x,y = centre(box)
                matches = [key for key, polygon in self.equipment_zones if
                           cv2.pointPolygonTest(polygon, (x/self.width, y/self.height), False) >= 0]
                if len(matches) == 1:
                    counts[matches[0]] += 1
                else:
                    unassigned += 1
            return dict(t=t, plates=plates, reused=reused, zoneCounts=dict(counts=counts, unassigned=unassigned))
        raw_people = [] if reused else self.person_detections(rgb, prepared, t, primary)
        if reused:
            self.tracker.frame_id += 1
            people = []
        else:
            people = self.people(rgb, raw_people, t)
            coordinates = self.boxes or [(*np.min(self.polys['rackMain'],axis=0), *np.max(self.polys['rackMain'],axis=0))]
            approach = (min(b[0] for b in coordinates)-self.width*.09, min(b[1] for b in coordinates)-self.height*.09,
                        max(b[2] for b in coordinates)+self.width*.09, max(b[3] for b in coordinates)+self.height*.09)
            self.nearby = any(d[2]>=PERSON_CONF and intersection(approach,d[0]) for d in raw_people)
            if self.member_recognition is not None and self.nearby:
                self.member_recognition.observe(rgb, people, approach, t)
        equipment = [d for d in all_dets if d[1] != 'weight_plate' and not self.contains('mirror', centre(d[0]))]
        if not reused:
            self.crossing_review.update(equipment, t)
        in_zone = [d for d in equipment if any(self.contains(zone, centre(d[0])) for zone in ('rackMain','rackCenter'))]
        latest, stale = self.persistence.update([d for d in in_zone if d[1] == 'dumbbell'], t, reused)
        matched, observations = self.slots(rgb, equipment, raw_people, latest, stale, t, reused)
        if not reused:
            self.motion.items = {key: item for key,item in self.motion.items.items() if t-item['last'][0] <= 4}
            for key, det in self.equipment.update(equipment, t):
                box, label, _ = det
                if label != 'dumbbell':
                    continue
                point = centre(box)
                owner = self.ownership.update(key, box, people, t)
                if any(iou(box, fixed) >= .7 for fixed in latest):
                    owner = None
                # A person standing in front of the rack overlaps many fixed
                # dumbbell boxes. Such overlap is not visual carry evidence.
                if not self.contains('rackMain', point) and not self.contains('rackCenter', point):
                    if owner is not None:
                        owner['carrying'] = True
                covered = any(inside(d[0],point) for d in raw_people)
                visible = owner is not None and t-self.last_visible.get(owner['trackId'],-math.inf) <= max(2*self.step,1)
                self.motion.update(key, box, matched.get(det), owner, covered, visible, t)
            self.crossing_review.observe_departures(equipment, people, t, self.on_machine)
            self.crossing_review.record_contacts(people, t)
            if self.config.adaptiveTracking:
                if self.nearby:
                    self.approach_until = t + 2
                contacts = self.crossing_review.contacts
                if (contacts and contacts[-1][0] == t) or any(p['carrying'] for p in people):
                    self.interaction_until = t + 2
            for person in people:
                row = self.tracks[person['trackId']]
                row['carryingFrames'] += person['carrying']
                if not person['weak']:
                    self.last_visible[person['trackId']] = t
        distinct = []
        for det in in_zone:
            if any(iou(det[0], d[0]) > .30 for d in distinct):
                self.dedupe += 1
            else:
                distinct.append(det)
        held = sum(any(intersection(d[0], p['box']) >= .6*area(d[0]) for p in people) for d in distinct)
        self.held += held
        count = len(distinct)-held
        self.smooth.append(min(self.config.rackFull,count))
        smooth = math.floor(statistics.median(self.smooth))
        if self.level is None:
            self.level = smooth
        if self.level != smooth:
            self.level_agree = 0
            self.level_hits += 1
            if self.level_hits >= max(1, math.floor(self.config.holdSeconds/self.step+.5)):
                self.level, self.level_hits = smooth, 0
        else:
            self.level_agree += 1
            if self.level_agree >= 2:
                self.level_agree = self.level_hits = 0
        display = [box_json(*d) for d in equipment]
        result = dict(t=t, reused=reused, rackRaw=min(self.config.rackFull,count), rackDetected=len(in_zone), rackCounted=count,
             rackSmooth=smooth, rackHeld=self.level, slotsOccupied=sum(self.baseline), slotStates=list(self.baseline),
             slotPending=[bool(p) for p in self.pending], projectionInitializing=not self.projection_initialized,
             equipment=display, plates=plates,
             dumbbells=[d for d in display if d['cls']=='dumbbell'], barbellDets=[d for d in display if d['cls']=='barbell'],
             carryingIds=[p['trackId'] for p in people if p['carrying']], persons=people, carrierMode='person')
        result['displayEquipment'] = self.display_boxes(equipment, t, reused)
        if self.persistence.samples >= 3:
            result['rackPersistentCount'] = len(latest)+len(stale)+sum(d[1] != 'dumbbell' for d in in_zone)
        if observations is not None:
            result['slotObservations'] = observations
        return result

    def add_appearance_evidence(self, transitions, source, end, check_cancel):
        visible_times = {t for readings in self.appearance_reads.values() for t, state in readings if state != 'unknown'}
        diagnostics = dict(visibleSamples=len(visible_times), sampleFps=1 / self.appearance_step,
                           changes=0, supportedInteractions=0, ambiguousInteractions=0)
        ordinary = list(transitions)
        for position in self.appearance['positions']:
            self.add_position_changes(transitions, ordinary, source, end, check_cancel, diagnostics, position)
        return diagnostics

    def position_changes(self, position):
        # Live proposals, clip verification and final scoring share the same
        # append-only observations. Only advance past newly appended readings.
        key = position['id']
        readings = self.appearance_reads[key]
        progress = self.appearance_progress.get(key)
        if progress is None or progress[0] is not readings or len(readings) < progress[1]:
            index, segments = 0, []
        else:
            _, index, segments = progress
        for i in range(index, len(readings)):
            t, observation = readings[i]
            if observation != 'unknown' and (not segments or t - segments[-1].last_read_at > MAX_HIDDEN_SECONDS):
                segments.append(SlotChangeTracker(SlotHistory(max(HOLD, self.config.holdSeconds))))
            if segments:
                segments[-1].update(t, observation, self.appearance_step)
        self.appearance_progress[key] = (readings, len(readings), segments)
        for segment in segments:
            yield segment.changes

    def wrist_contact(self, source, change, position, bounds, check_cancel, *, source_offset=0):
        return_grip = position['returnGrip'] if change.kind == 'RETURN' else None
        grips = (return_grip, return_grip) if return_grip else position['grips']
        if len(position['patches']) != 1 and len(grips) != 2:
            return None
        return verify_wrist_contact(source, change, position['box'], position['approach'], bounds,
            check_cancel, view=self.appearance_view, grips=grips, contact_rate=position['contactFps'],
            sequential_grips=return_grip is not None, source_offset=source_offset)

    def nearby_motion(self, change, point, ordinary):
        neighbour_distance = 55 * self.appearance_view.width / 2560
        return [motion for motion in ordinary if motion['kind'] == change.kind
                and change.previous_visible_at - 1 <= motion['t'] <= change.changed_at + 2
                and math.dist(point, motion['point']) <= neighbour_distance]

    def add_position_changes(self, transitions, ordinary, source, end, check_cancel, diagnostics, position):
        box = self.appearance_view.box(position['box'])
        point = centre(box)
        next_vacancy = 0
        for changes in self.position_changes(position):
            vacancy = None
            for change in changes:
                check_cancel()
                diagnostics['changes'] += 1
                previous = change.previous_visible_at
                if change.kind == 'TAKE':
                    next_vacancy += 1
                    vacancy = ('cam04-appearance', position['id'], next_vacancy)
                link = vacancy
                if change.kind == 'RETURN':
                    vacancy = None
                if previous is None or change.changed_at - previous > 4:
                    continue
                nearby = self.nearby_motion(change, point, ordinary)
                attributes = dict(vacancy=link, referenceBox=box, interactionStart=previous,
                                  referenceId=position['id'], referencePockets=len(position['patches']))
                if nearby:
                    motion = nearby[0]
                    mx, my = motion['point']
                    if (len(position['patches']) == 1 and len(nearby) == 1 and 'referenceBox' not in motion
                            and box[0] <= mx <= box[2] and box[1] <= my <= box[3]):
                        motion.update(attributes)
                        diagnostics['supportedInteractions'] += 1
                    else:
                        diagnostics['ambiguousInteractions'] += 1
                    continue
                contact = self.wrist_contact(source, change, position, (self.config.start, end), check_cancel)
                if contact is None:
                    diagnostics['ambiguousInteractions'] += 1
                    self.crossing_review.appearance_cues.append(dict(kind=change.kind, t=change.changed_at,
                        confirmedAt=change.confirmed_at, point=point, strength=0, appearance=True))
                    continue
                tid = track_for_wrist_contact(contact, self.frames)
                transitions.append(dict(kind=change.kind, t=change.changed_at, confirmedAt=change.confirmed_at,
                    slot=None, item=None, point=point, crossing=True, trackId=tid,
                    evidence='slot-appearance-and-wrist', **attributes))
                diagnostics['supportedInteractions'] += 1

    def live_result(self):
        """Return a provisional snapshot without changing final track scores.

        Appearance and identity evidence can require later frames or a second
        pass, so this snapshot must never be treated as the final ledger.
        """
        if not self.frames or self.config.equipmentOnly:
            return dict(events=[], log=[])
        transitions = align_slot_evidence(self.motion.events, self.flips, self.boxes)
        tracks = {tid: {'score': 0} for tid in self.tracks}
        events = [event for event in score(transitions, self.frames, tracks, self.config.graceSeconds)
                  if event['kind'] != 'PENDING']
        appearance_cues = []
        if self.appearance is not None:
            for position in self.appearance['positions']:
                point = centre(self.appearance_view.box(position['box']))
                for changes in self.position_changes(position):
                    for change in changes:
                        previous = change.previous_visible_at
                        if previous is not None and change.changed_at - previous <= 4:
                            appearance_cues.append(dict(kind=change.kind, t=change.changed_at,
                                confirmedAt=change.confirmed_at, point=point, strength=0, appearance=True))
        events.extend(self.crossing_review.events(self.frames, events, appearance_cues=appearance_cues))
        events.sort(key=lambda event: event['t'])
        starts = sum(event['kind'] == 'TAKE' for event in self.motion.events)
        for event in events:
            event['identity'] = self.tracks.get(event.get('trackId'), {}).get('identity')
        return dict(events=events, log=[
            f'{len(self.frames)} backend samples. {starts} carry starts and '
            f'{len(self.motion.events) - starts} carry stops.',
            'Live events are provisional and can change as more evidence arrives.',
        ])

    def offer_live_evidence(self, clips, snapshot, check_cancel):
        for event in snapshot['events']:
            if event['kind'] in ('TAKE', 'RETURN') and event['confirmed']:
                clips.offer(event, event['t']-4, max(event['t']+5, event['confirmedAt']))
        if self.appearance is None:
            return
        for position in self.appearance['positions']:
            point = centre(self.appearance_view.box(position['box']))
            for changes in self.position_changes(position):
                for change in changes:
                    previous = change.previous_visible_at
                    if previous is None or change.changed_at - previous > 4:
                        continue
                    key = live_event_key(change.kind, change.changed_at, position['id'])
                    if key in clips.pending or key in clips.submitted or self.nearby_motion(change, point, self.motion.events):
                        continue
                    index = bisect_left(self.frames, previous - 2, key=lambda frame: frame['t'])
                    frames = self.frames[index:]
                    proposal = dict(kind=change.kind, t=change.changed_at, confirmedAt=change.confirmed_at,
                                    trackId=None, slot=None, durationSec=None, points=0, scored=False,
                                    confirmed=True, liveKey=key, evidence='slot-appearance-and-wrist')

                    def verify(event, source, start, end, change=change, position=position, frames=frames):
                        contact = self.wrist_contact(source, change, position, (start, end), check_cancel,
                                                     source_offset=start)
                        if contact is not None:
                            tid = track_for_wrist_contact(contact, frames)
                            return dict(event, trackId=tid, identity=self.matcher.labels.get(tid))

                    clips.offer(proposal, min(previous-1, change.changed_at-4),
                                max(change.changed_at+5, change.confirmed_at), verify)

    def result(self, source=None, end=None, check_cancel=lambda: None):
        frames = self.frames
        if self.config.equipmentOnly:
            return dict(frames=frames, events=[])
        started = time.perf_counter()
        transitions = align_slot_evidence(self.motion.events, self.flips, self.boxes)
        appearance = None
        if self.appearance is not None and source is not None:
            appearance = self.add_appearance_evidence(transitions, source, end, check_cancel)
        events = score(transitions, frames, self.tracks, self.config.graceSeconds)
        events.extend(self.crossing_review.events(frames, events))
        events.sort(key=lambda event: event['t'])
        self.stage_seconds['eventVerification'] = time.perf_counter() - started
        started = time.perf_counter()
        # A unique appearance-supported pickup/return can reconcile two
        # provisional P numbers. Scores stay on their original raw tracks.
        self.tracking_stats['ambiguousActorPairs'] = 0
        links = self.matcher.views.event_links(events, self.matcher.peers, self.tracking_stats)
        self.tracking_stats['eventIdentityLinks'] = self.matcher.reconcile_event_links(links)
        labels = {tid: label for tid, label in self.matcher.labels.items() if tid in self.tracks}
        linked = {(a, b) for a, b in links if a in labels and labels[a] == labels.get(b)}
        self.tracking_stats['pendingIdentityTracks'] = len(self.tracks) - len(labels)
        groups = defaultdict(list)
        for tid, label in labels.items():
            groups[label].append(tid)
        identities = []
        long_links = 0
        for label, members in groups.items():
            members.sort(key=lambda tid: (self.tracks[tid]['firstT'], tid))
            best = max((self.matcher.matches[i] for i in members if i in self.matcher.matches), default=None)
            identities.append(identity_summary(label, sorted(members), self.tracks, best))
            for a, b in zip(members, members[1:]):
                if self.tracks[b]['firstT'] - self.tracks[a]['lastT'] > 60 and tuple(sorted((a, b))) not in linked:
                    long_links += 1
        self.tracking_stats['sessionLinks'] = long_links
        # Complete the pending prefix of a resolved track in saved playback.
        for tid, track in self.tracks.items():
            track['identity'] = labels.get(tid)
        for frame in frames:
            for person in frame.get('persons', ()):
                person['identity'] = labels.get(person['trackId'])
        for transition in transitions:
            transition['identity'] = labels.get(transition['trackId'])
        self.stage_seconds['identityGrouping'] = time.perf_counter() - started
        for event in events:
            event['identity'] = labels.get(event['trackId'])
            if event.get('kind') == 'RETURN' and event.get('takeId') in self.matcher.views.pair_scores:
                event['appearanceSimilarity'] = self.matcher.views.pair_scores[event['takeId']]
            # Only describe boxes actually observed near the contact. These
            # normalized coordinates also work on scaled evidence clips.
            if event.get('confirmed') and event['trackId'] is not None:
                i = bisect_left(frames, event['t'], key=lambda f: f['t'])
                for f in sorted(frames[max(0, i-1):i+1], key=lambda f: abs(f['t'] - event['t'])):
                    actor = next((p for p in f.get('persons', []) if p['trackId'] == event['trackId']), None)
                    if actor and abs(f['t'] - event['t']) <= .25:
                        event['actorBox'] = [round(float(v / scale), 6) for v, scale in
                                             zip(actor['box'], (self.width, self.height) * 2)]
                        event['actorTime'] = f['t']
                        break
        detected = [f['rackDetected'] for f in frames]
        counted = [f['rackCounted'] for f in frames]
        occupied = [f['slotsOccupied'] for f in frames]
        starts = sum(e['kind']=='TAKE' for e in self.motion.events)
        stops = len(self.motion.events)-starts
        plus, minus = sum(e['points']==1 for e in events), sum(e['points']==-1 for e in events)
        diagnostics = dict(samples=len(frames), minDetected=min(detected), maxDetected=max(detected),
            overFullFrames=sum(n>self.config.rackFull for n in counted), detectedTransitions=sum(a!=b for a,b in zip(detected,detected[1:])),
            heldExcluded=self.held, dupesDropped=self.dedupe, minCounted=min(counted), maxCounted=max(counted),
            detectedMode=Counter(detected).most_common(1)[0][0], carryStarts=starts, carryStops=stops,
            carrierMode='person', trackCount=len(self.tracks), identityCount=len(identities),
            personRecoveryCalls=self.person_recovery_calls, personRecoveryAdded=self.person_recovery_added,
            mergedGroups=sum(len(g['trackIds'])>1 for g in identities), minSlots=min(occupied), maxSlots=max(occupied),
            startSlots=occupied[0], endSlots=occupied[-1], slotFlips=self.confirmed)
        diagnostics['tracking'] = dict(self.tracking_stats, lateralCandidates=getattr(self.tracker, 'lateral_candidates', 0),
                                       motionCandidates=getattr(self.tracker, 'motion_candidates', 0),
                                       deferredCrops=getattr(self.tracker, 'deferred_crops', 0),
                                       possibleHandoffs=self.tracking_stats['possibleHandoffs'],
                                       handoffExamples=self.handoff_examples,
                                       stageSeconds={k: round(v, 3) for k, v in self.stage_seconds.items()})
        if self.config.adaptiveTracking:
            diagnostics['tracking']['framesByTargetFps'] = dict(self.adaptive_counts)
        if appearance is not None:
            diagnostics['cam04SlotAppearance'] = appearance
        if self.member_recognition is not None:
            diagnostics['memberRecognition'] = self.member_recognition.suggest(events)
        result = dict(frames=frames, tracks=sorted(self.tracks.values(),key=lambda row: row['trackId']), events=events,
            transitions=transitions, identities=identities, trackIdentity=labels, diagnostics=diagnostics,
            log=[f'{len(frames)} backend samples. {starts} carry starts and {stops} carry stops.'],
            scoredPlus=plus, scoredMinus=minus, netPoints=plus-minus,
            pendingCount=sum(e['kind']=='PENDING' for e in events), unconfirmedCount=0,
            inconclusiveCount=sum(e['kind']=='INCONCLUSIVE' or (e['kind']=='RETURN' and not e['scored']) for e in events),
            rawTransitions=self.raw_changes, heldTransitions=self.confirmed)
        if self.boxes:
            result['physicalSlots'] = self.config.slotBoxes
        if appearance and appearance['visibleSamples']:
            result['log'].append(f"CAM 04 calibrated rack position: {appearance['supportedInteractions']} supported interactions, "
                                 f"{appearance['ambiguousInteractions']} unresolved.")
        if self.member_recognition is not None:
            recognition = diagnostics['memberRecognition']
            if recognition['status'] == 'ready':
                result['log'].append(f"Member recognition: {recognition['suggestedEvents']} event suggestions from "
                                     f"{recognition['enrolledProfiles']} enrolled profiles.")
            else:
                notes = {
                    'models-unavailable': 'Member recognition models could not be loaded.',
                    'no-portraits': 'Member recognition has no eligible portrait enrollments.',
                    'no-usable-portraits': 'Member recognition found no usable face in the enrolled portraits.',
                }
                result['log'].append(notes[recognition['status']])
        return result


def render_sample(rgb, frame, physical_boxes, destination):
    image = cv2.cvtColor(rgb, cv2.COLOR_RGB2BGR)
    for item in frame.get('equipment', frame.get('plates', [])):
        cv2.rectangle(image, (round(item['x0']),round(item['y0'])), (round(item['x1']),round(item['y1'])), (90,200,130), 2)
    for person in frame.get('previewPeople', frame.get('persons', [])):
        l,t,r,b = map(round, person['box'])
        color = (80,200,240) if person.get('carrying') else (240,160,100)
        cv2.rectangle(image, (l,t), (r,b), color, 2)
        label = (f"{person.get('identity') or 'Pending'} / T{person['trackId']}"
                 if 'trackId' in person else 'Person')
        if person.get('carrying'):
            label += ' CARRYING'
        cv2.putText(image,label,(l,max(18,t-4)),cv2.FONT_HERSHEY_SIMPLEX,.6,color,2)
    for i, box in enumerate(physical_boxes):
        l,t,r,b = map(round,box)
        evidence = frame['slotObservations'][i]
        color = (154,146,132) if evidence == 'unknown' else (50,170,235) if frame['slotPending'][i] else \
            (90,200,130) if frame['slotStates'][i] else (82,82,235)
        cv2.rectangle(image,(l,t),(r,b),color,1)
    label = f"{frame['t']:.2f}s · CAM 04"
    if 'slotsOccupied' in frame:
        label += f"   {frame['slotsOccupied']}/32 {'physical slots' if physical_boxes else 'projection bins'}"
    cv2.putText(image,label,(12,28),cv2.FONT_HERSHEY_SIMPLEX,.65,(230,230,230),2)
    if not cv2.imwrite(str(destination), image):
        raise OSError('Could not write annotated sample.')


def native_frames(decoder, width, height, check_cancel):
    """Read timestamped RGB frames without the CFR resampling filter."""
    time_base = None
    frame_bytes = width * height * 3
    for line in decoder.stderr:
        check_cancel()
        if b'Parsed_showinfo_' not in line:
            continue
        base = re.search(rb'config in time_base: (\d+)/(\d+)', line)
        if base:
            time_base = float(Fraction(int(base[1]), int(base[2])))
            continue
        sample = re.search(rb'\bn:\s*\d+\s+pts:\s*(-?\d+)\b', line)
        if sample is None:
            if b'pts_time:NOPTS' in line:
                raise RuntimeError('Video frame is missing a presentation timestamp.')
            continue
        data = decoder.stdout.read(frame_bytes)
        if time_base is None or len(data) != frame_bytes:
            raise RuntimeError('Video decoder did not return a complete timestamped frame.')
        duration = re.search(rb'\bduration:\s*(\d+)', line)
        yield (int(sample[1]) * time_base, int(duration[1]) * time_base if duration else 0,
               np.frombuffer(data, np.uint8).reshape(height, width, 3))


def preview_person_tracks(detections, tracked):
    """Use the tracker assignment for this observation, including weak matches."""
    by_box = {tuple(person['box']): person for person in tracked}
    display = []
    for box, label, confidence in detections or ():
        match = by_box.get(tuple(box))
        if confidence < PERSON_CONF and match is None:
            continue
        person = box_json(box, label, confidence)
        person['box'] = box
        person['weak'] = confidence < PERSON_CONF
        if match is not None:
            person.update(trackId=match['trackId'], identity=match.get('identity'))
        display.append(person)
    return display


def native_preview(state, pts, predictions, matched_row, preview_people):
    if matched_row is not None:
        return dict(matched_row, t=pts)
    previous = state.frames[-1] if state.frames else dict(
        rackRaw=0, rackDetected=0, rackCounted=0, rackSmooth=0, rackHeld=0, slotsOccupied=0,
        slotStates=[], slotPending=[], slotObservations=['unknown'] * FULL, carrierMode='person')
    if predictions[1] is None:
        # Only display past equipment observations. A rule tick always gets
        # fresh detections, including during a rack interaction.
        # Keep the same style until the next equipment check. A skipped pass
        # is not a missed detection. Preserve the original observation time.
        held = [item for item in previous.get('displayEquipment', [])
                if pts - item['observedAt'] <= (2 if item['stale'] else .25)]
        return dict(previous, t=pts, equipment=[], plates=[], displayEquipment=held,
                    dumbbells=[], barbellDets=[], persons=[], carryingIds=[], previewPeople=preview_people)
    equipment = [box_json(*d) for d in predictions[1]
                 if d[1] != 'weight_plate' and not state.contains('mirror', centre(d[0]))]
    return dict(previous, t=pts, equipment=equipment, displayEquipment=None,
                dumbbells=[d for d in equipment if d['cls'] == 'dumbbell'],
                barbellDets=[d for d in equipment if d['cls'] == 'barbell'], persons=[], carryingIds=[],
                previewPeople=preview_people)


def analyze_native_frames(decoder, state, end, count, source_rate, check_cancel):
    """Add timestamped detections while keeping the original rule sampling clock."""
    start, rate = state.config.start, state.config.sampleFps
    detector_rate = state.config.detectorFps
    subsamples = state.subsamples
    limit = (count - 1) * subsamples + 1
    frames = native_frames(decoder, state.width, state.height, check_cancel)
    tick = 0
    interval = 1 / source_rate if source_rate > 0 else 0
    current = next(frames, None)
    while current is not None:
        next_frame = next(frames, None)
        t, duration, rgb = current
        check_cancel()
        if next_frame is None:
            boundary = min(end - start, t + max(duration or interval, 1e-7))
        else:
            boundary = next_frame[0]
            if boundary > t:
                interval = boundary - t
        # A detector tick selects the last native picture at or before it.
        # Always keep rule samples and the final native frame for progress.
        if state.config.adaptiveTracking:
            detector_rate = state.tracking_rate(start + t)
        if detector_rate is not None:
            # Compare both endpoints on the same clock even when the rate changes.
            first_tick = math.ceil((t - 1e-9) * detector_rate)
            next_tick = math.ceil((boundary - 1e-9) * detector_rate)
            rule_sample = tick < limit and tick / (rate * subsamples) < boundary - 1e-9
            if first_tick >= next_tick and not rule_sample and next_frame is not None:
                current = next_frame
                continue
            if state.config.adaptiveTracking:
                state.adaptive_counts[detector_rate] += 1
        if detector_rate is not None and not rule_sample and not state.config.equipmentOnly:
            predictions = state.predictions(rgb, include_equipment=False)
        else:
            predictions = state.predictions(rgb)
        matched = None
        tracked = None
        # FFmpeg's sampled path uses fps:start_time=0:round=up. A rule tick
        # sees the latest decoded frame at or before that tick's timestamp.
        while tick < limit and tick / (rate * subsamples) < boundary - 1e-9:
            i, subtick = divmod(tick, subsamples)
            sample_time = start + i / rate
            if subtick:
                tracked = state.intermediate(rgb, sample_time + subtick / (rate * subsamples), predictions)
            else:
                matched = state.sample(rgb, sample_time, predictions)
                state.frames.append(matched)
            tick += 1
        display_people = []
        if matched is None and not state.config.equipmentOnly:
            if tracked is None:
                tracked = state.people(rgb, predictions[2], start + t, record=False)
            display_people = preview_person_tracks(predictions[2], tracked)
        yield rgb, native_preview(state, start + t, predictions, matched, display_people), next_frame is None
        current = next_frame


def analyze_sampled_frames(decoder, state, config, width, height, count, check_cancel):
    frame_bytes = width * height * 3
    subsamples, rate = state.subsamples, config.sampleFps
    for sample in range((count - 1) * subsamples + 1):
        i, subtick = divmod(sample, subsamples)
        check_cancel()
        data = decoder.stdout.read(frame_bytes)
        if len(data) != frame_bytes:
            if not data and i == count - 1 and decoder.wait() == 0:
                break
            raise RuntimeError(f'Video decode ended at sample {i + 1} of {count}.')
        t = config.start + i / rate
        rgb = np.frombuffer(data, np.uint8).reshape(height, width, 3)
        if subtick:
            state.intermediate(rgb, t + subtick / (rate * subsamples))
            continue
        row = state.sample(rgb, t)
        state.frames.append(row)
        yield rgb, row, False


def process_video(video_path, config=None, *, clip_dir=None, render_dir=None, progress=None,
                  preview=None, live=None, check_cancel=lambda: None, member_recognition=None,
                  stream_url=None, wait_for_upload=lambda: None, report_ready=None, live_evidence=None,
                  stage=lambda value: None, identity_session=None):
    """Analyze presentation-clock samples. API and CLI share this entry point."""
    config = config or Config()
    source = Path(video_path).resolve(strict=True)
    started = time.monotonic()
    input_source = stream_url or source
    native = config.uses_native_frames
    if native:
        width, height, duration, source_rate, source_count = probe(input_source, streaming=bool(stream_url), frame_metadata=True)
    else:
        width,height,duration = probe(input_source, streaming=True) if stream_url else probe(source)
    end = min(config.end or duration,duration)
    count = math.ceil((end-config.start)*config.sampleFps)
    if count <= 0:
        raise ValueError('The requested source window is empty.')
    session_options = {} if identity_session is None else dict(identity_session=identity_session)
    state = VideoAnalysis(config, width, height, member_recognition, **session_options)
    last_live = 0.0
    if render_dir is not None:
        render_dir = Path(render_dir)
        render_dir.mkdir(parents=True,exist_ok=True)
    input_options = ['-protocol_whitelist', 'http,tcp', '-format_whitelist', FORMATS] if stream_url else INPUT
    cmd = ['ffmpeg', '-nostdin', '-hide_banner', '-nostats', '-v', 'info' if native else 'error',
           '-filter_threads', '1', '-threads', '2', *input_options]
    # Even seeking to zero can require WebM cues in ranges that are still uploading.
    if not stream_url or config.start > 0:
        cmd += ['-ss', str(config.start)]
    cmd += ['-i', str(input_source), '-an']
    if native:
        filters = 'showinfo=checksum=0'
        if end < duration:
            filters = f'trim=end={end - config.start},{filters}'
        cmd += ['-map', '0:v:0', '-vf', filters, '-fps_mode', 'passthrough']
    else:
        cmd += ['-vf', f'fps={config.sampleFps * state.subsamples}:start_time=0:round=up:eof_action=pass',
                '-frames:v', str((count-1)*state.subsamples+1)]
    cmd += ['-threads', '1', '-pix_fmt', 'rgb24', '-f', 'rawvideo', '-']
    recorder = None
    if config.liveEvidence and config.evidence and not config.equipmentOnly and not config.skipUnchanged:
        if live_evidence is not None and clip_dir is not None:
            recorder = LiveEvidence(clip_dir, config.start, end, live_evidence, check_cancel,
                                    source=None if stream_url else source)
            cmd += recorder.encoder_arguments()
    decoder = None
    decoded = False
    analyzed = 0
    last_preview = -math.inf
    try:
        decoder = subprocess.Popen(cmd, stdout=subprocess.PIPE,
                                   stderr=subprocess.PIPE if native else subprocess.DEVNULL)
        if native:
            estimated_count = source_count if config.start == 0 and end == duration else 0
            estimated_count = estimated_count or round((end - config.start) * source_rate)
            if config.adaptiveTracking:
                estimated_count = 0  # Estimate from observed coverage as tracking speed changes.
            if config.detectorFps is not None:
                target_count = math.ceil((end - config.start) * config.detectorFps)
                estimated_count = min(estimated_count or target_count, target_count)
            rows = analyze_native_frames(decoder, state, end, count, source_rate, check_cancel)
        else:
            rows = analyze_sampled_frames(decoder, state, config, width, height, count, check_cancel)
        first_frame_time = None
        for analyzed, (frame, row, last_source_frame) in enumerate(rows, 1):
            now = time.monotonic()
            if preview is not None and (not native or now - last_preview >= .2 or last_source_frame):
                # Publish pixels from the exact decoded sample used for this row.
                # The console draws this JPEG with the matching tracking overlay.
                ok, jpeg = cv2.imencode('.jpg', cv2.cvtColor(frame, cv2.COLOR_RGB2BGR),
                                        [cv2.IMWRITE_JPEG_QUALITY, 82])
                if not ok:
                    raise RuntimeError('Could not encode the analysis preview frame.')
                preview(analyzed, jpeg.tobytes())
                last_preview = now
            if render_dir is not None:
                destination = render_dir / f'f{analyzed:05d}.jpg'
                if destination.exists():
                    raise ValueError('Use a new render directory.')
                render_sample(frame, row, state.boxes, destination)
            if progress:
                if native:
                    if first_frame_time is None:
                        first_frame_time = row['t']
                    covered = row['t'] - first_frame_time
                    estimate = estimated_count
                    if not estimate and covered >= .5:
                        estimate = 1 + round((analyzed - 1) * (end - first_frame_time) / covered)
                    total = analyzed if last_source_frame else 0
                    if not last_source_frame and estimate:
                        total = max(analyzed + 1, estimate)
                    progress(row, analyzed, total, state.skipped, now - started,
                             estimated_total=not last_source_frame)
                else:
                    progress(row, analyzed, count, state.skipped, now - started)
            if (live or recorder) and now - last_live >= 2:
                snapshot = state.live_result()
                if live:
                    live(snapshot)
                if recorder:
                    state.offer_live_evidence(recorder, snapshot, check_cancel)
                    recorder.advance(row['t'])
                last_live = time.monotonic()
        if decoder.wait() != 0:
            raise RuntimeError('Video decoding failed.')
        if recorder and state.frames:
            state.offer_live_evidence(recorder, state.live_result(), check_cancel)
            recorder.advance(end, finished=True)
        decoded = True
    finally:
        _shutdown_subprocess(decoder, close_stdout=True)
        if decoder is not None and decoder.stderr is not None:
            decoder.stderr.close()
        if recorder:
            stage('verifying_events')
            recorder.close(drain=decoded)
    if not state.frames:
        raise ValueError('The source contains no sampled frames.')
    wait_for_upload()
    stage('verifying_events')
    result = state.result(source, end, check_cancel)
    result.update(width=width,height=height,duration=duration,sampleFps=config.sampleFps,
                  graceSeconds=config.graceSeconds, skipped=state.skipped, personProbes=state.person_probes)
    if config.adaptiveTracking:
        result['adaptiveTracking'] = True
    if config.allFrames:
        result['allFrames'] = True
    if config.detectorFps is not None:
        result['detectorFps'] = config.detectorFps
    if native:
        result['analyzedFrames'] = analyzed
    evidence = []
    if config.evidence and clip_dir is not None and not state.skipped:
        for index, event in enumerate(result['events']):
            if event['kind'] not in ('TAKE','RETURN','MISSING','INCONCLUSIVE'):
                continue
            windows = event_windows(event,result['events'],end,config.graceSeconds)
            if not windows:
                continue
            event['windows'] = windows
            evidence.append((index, event, windows))
    result['elapsedSeconds'] = round(time.monotonic()-started,3)
    if report_ready:
        report_ready(result)
    if evidence:
        stage('completing_evidence')
        clip_dir = Path(clip_dir)
        clip_dir.mkdir(parents=True, exist_ok=True)
        clips = {}
        result['evidenceErrors'] = []
        for index, event, windows in evidence:
            key = tuple((w['start'], w['end']) for w in windows)
            if key not in clips:
                filename = f'event-{index}.mp4'
                try:
                    encode_evidence(source,windows,clip_dir/filename,check_cancel)
                except InterruptedError:
                    raise
                except Exception:
                    logging.exception('Could not encode evidence for event %s', index)
                    (clip_dir/filename).unlink(missing_ok=True)
                    clips[key] = None
                else:
                    clips[key] = filename
            if clips[key] is None:
                result['evidenceErrors'].append(index)
            else:
                event['clip'] = clips[key]
    result['elapsedSeconds'] = round(time.monotonic()-started,3)
    return result
