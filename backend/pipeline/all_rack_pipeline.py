"""Canonical CAM 04 video analysis used by the operator console and batch CLI."""
from collections import Counter, defaultdict, deque
from dataclasses import dataclass, field
from functools import lru_cache
import json
import logging
import math
from pathlib import Path
import statistics
import subprocess
import time
from types import SimpleNamespace

import cv2
import numpy as np
import onnxruntime as ort
from ultralytics.engine.results import Boxes

from identity.retained_botsort import GALLERY_SIZE, REID_THRESHOLD, RetainedBoTSORT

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
MODEL_PATHS = ('weights/cam04cctv-v1.onnx', 'weights/yolov8n.onnx', 'models/yolo26n-reid.onnx')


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
    zones: dict = field(default_factory=dict)
    skipUnchanged: bool = False
    personDetail: bool = False
    equipmentOnly: bool = False
    equipmentZones: list = field(default_factory=list)
    evidence: bool = True

    def __post_init__(self):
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


def inside(box, point):
    return box[0] <= point[0] <= box[2] and box[1] <= point[1] <= box[3]


def size(box):
    return min(box[2] - box[0], box[3] - box[1])


def box_json(box, label, confidence):
    return dict(zip(('x0', 'y0', 'x1', 'y1', 'cls', 'conf'), (*box, label, confidence)))


def probe(path):
    data = json.loads(subprocess.check_output(['ffprobe', '-v', 'error', *INPUT, '-select_streams', 'v:0',
        '-show_entries', 'stream=width,height:format=duration', '-of', 'json', str(path)], timeout=20))
    stream = data['streams'][0]
    width, height = stream['width'], stream['height']
    duration = float(data['format']['duration'])
    if not (2 <= width <= 4096 and 2 <= height <= 2160 and 0 < duration <= 86400):
        raise ValueError('Unsupported video dimensions or duration.')
    return width, height, duration


@lru_cache(maxsize=3)
def session(index):
    options = ort.SessionOptions()
    options.intra_op_num_threads = 2
    options.inter_op_num_threads = 1
    options.add_session_config_entry('session.intra_op.allow_spinning', '0')
    return ort.InferenceSession(str(ROOT / MODEL_PATHS[index]), options, providers=['CPUExecutionProvider'])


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
    def __init__(self):
        self.tracks = {}
        self.next_id = 1

    def update(self, detections, t):
        self.tracks = {key: old for key, old in self.tracks.items() if t - old[0] <= 4}
        candidates = []
        for index, (box, _, _) in enumerate(detections):
            for key, (_, previous) in self.tracks.items():
                overlap = iou(box, previous)
                if overlap > .22:
                    candidates.append((-overlap, index, key))
        assigned, used = {}, set()
        for _, index, key in sorted(candidates):
            if index not in assigned and key not in used:
                assigned[index] = key
                used.add(key)
        for index, det in enumerate(detections):
            key = assigned.get(index)
            if key is None:
                key = self.next_id
                self.next_id += 1
            self.tracks[key] = (t, det[0])
            yield key, det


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
            state.update(samples=0, drop=None)
            return
        carry = state['carry']
        if owner is not None:
            state.update(samples=0, drop=None)
            person_box = owner['box']
            person_centre = centre(person_box)
            reach = self.distance((person_box[2], person_centre[1])) <= 45 * self.scale or \
                self.distance(person_centre) <= 75 * self.scale
            if not carry or carry['owner']['trackId'] != owner['trackId'] or t - carry['last'][0] > 2.5 * self.step:
                rest = state['rest']
                origin = rest if rest and t - rest[0] <= 2.5 * self.step else None
                pickup = not state['held'] and had_visible_owner and reach and self.near(box) and \
                    not self.on_machine(centre(box)) and not self.on_machine(person_centre) and \
                    (previous is None or (not gap and self.near(previous[1])))
                carry = state['carry'] = dict(owner=owner, first=current, origin=origin, hits=0, moved=False, pickup=pickup)
            state['held'] = True
            origin = carry['origin'] or carry['first']
            carry.update(owner=owner, last=current, hits=carry['hits'] + 1,
                         moved=carry['moved'] or self.moves(origin[1], box))
            first = carry['first']
            if t - first[0] > 5:
                carry['pickup'] = False
            if carry['pickup'] and carry['hits'] >= 2 and carry['moved']:
                crossing = origin[2] is not None and slot != origin[2] and carry['origin'] is not None
                outward = self.distance(centre(box)) > self.distance(centre(first[1])) + max(3*self.scale, size(box)*.18)
                if outward or crossing or (not self.resting(box, slot) and not self.resting(first[1], first[2])):
                    carry['pickup'] = False
                    self.emit('TAKE', first[0], t, owner, key, origin[2] if carry['origin'] else None, origin[1], crossing)
            return
        if not self.resting(box, slot):
            state.update(samples=0, drop=None, carry=None, rest=None)
            return
        if state['drop'] is None and carry and t - carry['last'][0] <= 1.5 * self.step:
            person_box = carry['owner']['box']
            if not self.on_machine(centre(person_box)) and self.near(carry['last'][1]) and \
                    centre(box)[1] < person_box[3] - min(size(box), .13 * (person_box[3] - person_box[1])):
                state['drop'] = dict(first=current, last=current, hits=0, eligible=carry['hits'] >= 2 and
                                     (carry['moved'] or self.moves(carry['last'][1], box)))
        drop = state['drop']
        if drop:
            if t - drop['last'][0] > 1.5 * self.step or self.moves(drop['first'][1], box):
                state.update(drop=None, carry=None)
            else:
                drop.update(last=current, hits=drop['hits'] + 1)
                if drop['hits'] >= self.settle and carry:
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


def identities_for(tracks, galleries, peers):
    groups = {tid: {tid} for tid in tracks}
    roots = {tid: tid for tid in tracks}
    matches = []
    for i, (a, ga) in enumerate(galleries.items()):
        for b, gb in list(galleries.items())[i+1:]:
            if b not in peers[a]:
                similarity = max(float(np.dot(x[1], y[1])) for x in ga for y in gb)
                if similarity >= REID_THRESHOLD:
                    matches.append((-similarity, a, b))
    for _, a, b in sorted(matches):
        ra, rb = roots[a], roots[b]
        if ra == rb or any(peers[x] & groups[rb] for x in groups[ra]):
            continue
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
        identities.append(dict(identity=label, trackIds=ids, frames=frames,
            firstT=min(tracks[i]['firstT'] for i in ids), lastT=max(tracks[i]['lastT'] for i in ids),
            carryingFrames=sum(tracks[i]['carryingFrames'] for i in ids), score=sum(tracks[i]['score'] for i in ids),
            bestCosine=max((-s for s, a, b in matches if a in members and b in members), default=None)))
        labels.update((i, label) for i in ids)
    return identities, labels


def event_windows(event, events, duration, grace):
    start = event['t']
    # A RETURN has its own evidence clip, beginning at the placement. The TAKE
    # clip can still show the pickup/holding period and its later outcome.
    if event['kind'] == 'RETURN':
        return [dict(start=start, end=min(duration, start+10))]
    take = next(e for e in events if e['kind'] == 'TAKE' and e['takeId'] == event['takeId'])
    related_return = next((e for e in events if e['kind'] == 'RETURN' and e['takeId'] == take['takeId']), None)
    outcome = related_return if event['kind'] == 'TAKE' else None
    t = take['t']
    windows = [(t, min(t+10, outcome['t'] if outcome else duration))]
    if outcome:
        windows.append((outcome['t'], outcome['t']+10))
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


def score(transitions, frames, tracks, grace):
    from bisect import bisect_right
    events, active, expired = [], [], []
    times = [f['t'] for f in frames]
    last_pickup = {}
    take_seq = 0
    seen_transitions = set()
    unmatched_reviews = {}

    def expire(t):
        for take in active[:]:
            if take['t'] + grace <= t:
                active.remove(take)
                expired.append(take)
                take['event']['holderTrackId'] = None
                tracks[take['trackId']]['score'] -= 1
                events.append(dict(take['event'], kind='MISSING', t=take['t']+grace, confirmedAt=None,
                    label='Not returned · grace expired', durationSec=grace, points=-1, scored=True,
                    note='Grace expired. This pickup remains eligible for a late return.'))

    def unique(candidates, transition):
        exact = [e for e in candidates if e['item'] == transition['item']]
        same_slot = [e for e in candidates if transition['slot'] is not None and e['slot'] == transition['slot']]
        return (exact or same_slot or candidates)[0] if len(exact or same_slot or candidates) == 1 else None

    for transition in sorted(transitions, key=lambda item: item['t']):
        t, tid, slot = transition['t'], transition['trackId'], transition['slot']
        key = (transition['kind'], t, tid, transition['item'])
        if key in seen_transitions:
            continue
        seen_transitions.add(key)
        expire(t)
        ix = max(0, bisect_right(times, t)-1)
        slot_label = f'slot {slot+1}' if slot is not None else 'slot unknown'
        event = dict(t=t, kind=transition['kind'], confirmedAt=transition['confirmedAt'], trackId=tid, slot=slot,
                     carryTime=t, takeId=None, durationSec=None, points=0, scored=False, confirmed=True,
                     evidence='carrying-and-slot-crossing' if transition['crossing'] else 'carrying')
        event.update({'from': frames[max(0, ix-1)]['slotsOccupied'], 'to': frames[ix]['slotsOccupied']})
        if transition['kind'] == 'TAKE':
            take_seq += 1
            previous = last_pickup.get(tid)
            group = previous[1] if previous and t-previous[0] <= 1 else take_seq
            if group == take_seq:
                last_pickup[tid] = (t, group)
            event.update(takeId=take_seq, pickupGroup=group, holderTrackId=tid, label=f'Take · {slot_label}',
                         note=f'Track {tid} began carrying equipment at the rack.')
            active.append(dict(transition, event=event))
        else:
            own = [take for take in active if take['trackId'] == tid]
            slots = [take for take in active if slot is not None and take['slot'] == slot]
            items = [take for take in active if take['item'] == transition['item']]
            late = [take for take in expired if take['trackId'] == tid or (slot is not None and take['slot'] == slot)]
            candidates = own or slots or items or late or (expired if len(expired) == 1 and not active else [])
            take = unique(candidates, transition)
            event['label'] = f'Return · {slot_label}'
            if take:
                take['event']['holderTrackId'] = None
                (active if take in active else expired).remove(take)
                tracks[tid]['score'] += 1
                event.update(takeId=take['event']['takeId'], durationSec=math.floor(t-take['t']+.5), points=1,
                             scored=True, note=f"Rack placement linked to take #{take['event']['takeId']}.")
            else:
                event['note'] = 'Possible rack placement. The corresponding take could not be identified uniquely. Review the source footage before awarding points.'
                # Simultaneous unknown-slot observations for one carrier are one
                # review incident, not several claims of verified returns. Keep
                # every item observation for audit; do not infer a quantity.
                if slot is None:
                    review_key = (t, tid)
                    observation = dict(item=transition['item'], point=transition.get('point'),
                                       confirmedAt=transition['confirmedAt'])
                    if review_key in unmatched_reviews:
                        unmatched_reviews[review_key]['observations'].append(observation)
                        continue
                    event['observations'] = [observation]
                    unmatched_reviews[review_key] = event
        events.append(event)
    expire(times[-1])
    for take in active:
        events.append(dict(take['event'], kind='PENDING', label='Take still open',
            durationSec=math.floor(times[-1]-take['t']+.5), note='The take remains open at the end of the clip.'))
    return sorted(events, key=lambda event: event['t'])


def _shutdown_subprocess(process, *, close_stdout=False):
    if process is None or process.poll() is not None:
        return
    if close_stdout and process.stdout is not None:
        try:
            process.stdout.close()
        except OSError:
            pass
    process.terminate()
    try:
        process.wait(timeout=2)
    except subprocess.TimeoutExpired:
        process.kill()
        process.wait()


def encode_evidence(source, windows, destination, check_cancel):
    command = ['ffmpeg', '-nostdin', '-v', 'error', '-n']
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
    process = subprocess.Popen(command, stderr=subprocess.DEVNULL)
    try:
        while True:
            check_cancel()
            try:
                if process.wait(timeout=.25) != 0:
                    raise RuntimeError('FFmpeg could not create the event clip.')
                break
            except subprocess.TimeoutExpired:
                pass
    finally:
        _shutdown_subprocess(process)


class VideoAnalysis:
    def __init__(self, config, width, height):
        self.config, self.width, self.height = config, width, height
        self.step = 1 / config.sampleFps
        self.subsamples = max(1, min(math.ceil(3 / config.sampleFps), math.floor(5 / config.sampleFps))) \
            if config.personDetail and not config.equipmentOnly else 1
        self.nearby = False
        self.polys = {key: self.polygon(config.zones.get(key, default)) for key, default in
                      [('rackMain', RACK_MAIN), ('rackCenter', RACK_CENTER), ('mirror', MIRROR)]}
        self.machines = [self.polygon(zone['points']) for zone in config.zones.get('machines', [])]
        self.equipment_zones = [(zone['id'], np.asarray(zone['points'], np.float32)) for zone in config.equipmentZones]
        self.boxes = [tuple(value * (width if i % 2 == 0 else height) for i, value in enumerate(box))
                      for box in config.slotBoxes or []]
        self.history = [SlotHistory(config.holdSeconds) for _ in self.boxes]
        self.machine_behind = [any(cv2.intersectConvexConvex(np.asarray([(x0,y0),(x1,y0),(x1,y1),(x0,y1)], np.float32),
            cv2.convexHull(poly))[0] > 0 for poly in self.machines) for x0,y0,x1,y1 in self.boxes]
        self.persistence = RackPersistence(self.step)
        self.equipment = EquipmentTracks()
        self.motion = CarryMotion(self.polys['rackMain'], self.step, width/2560, self.on_machine)
        self.tracker = None if config.equipmentOnly else RetainedBoTSORT(SimpleNamespace(
            track_buffer=60, track_high_thresh=PERSON_CONF, track_low_thresh=.1, new_track_thresh=PERSON_CONF,
            match_thresh=.75, fuse_score=True, gmc_method='sparseOptFlow', proximity_thresh=.45,
            appearance_thresh=.65, with_reid=True, model='auto'), config.sampleFps * self.subsamples)
        self.baseline = [False if self.boxes else True] * FULL
        self.pending = [0] * FULL
        self.agree = [0] * FULL
        self.last_raw = ['unknown'] * FULL if self.boxes else None
        self.raw_changes = self.confirmed = 0
        self.flips = []
        self.frames, self.tracks, self.last_visible = [], {}, {}
        self.galleries, self.peers = defaultdict(list), defaultdict(set)
        self.dedupe = self.held = 0
        self.smooth = deque(maxlen=5)
        self.level = None
        self.level_hits = self.level_agree = 0
        self.previous_detections, self.signature = None, None
        self.skipped = self.consecutive_skips = 0
        self.display = []
        self.person_probes = 0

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

    def people(self, rgb, detections, t, record=True):
        bgr = cv2.cvtColor(rgb, cv2.COLOR_RGB2BGR)
        features = [embedding(rgb, d[0]) if d[2] >= PERSON_CONF else None for d in detections]
        array = np.asarray([(*d[0], d[2], 0) for d in detections], np.float32).reshape(-1,6)
        # BoT-SORT consumes embeddings only for the high-confidence association pass.
        vectors = np.empty(len(features), dtype=object)
        vectors[:] = features
        tracked = self.tracker.update(Boxes(array, rgb.shape[:2]), img=bgr, feats=vectors, timestamp=t)
        if not record:
            return []
        people = []
        for row in tracked:
            tid, index = int(row[4]), int(row[-1])
            box, _, confidence = detections[index]
            cx, cy = centre(box)
            people.append(dict(trackId=tid, box=box, cx=cx, cy=cy, weak=confidence<PERSON_CONF, carrying=False))
            summary = self.tracks.setdefault(tid, dict(trackId=tid, frames=0, firstT=t, lastT=t,
                                                        carryingFrames=0, score=0, mirrorExcluded=0))
            summary['frames'] += 1
            summary['lastT'] = t
            if features[index] is not None:
                gallery = self.galleries[tid]
                gallery.append((area(box), features[index]))
                gallery.sort(key=lambda view: -view[0])
                del gallery[GALLERY_SIZE:]
        ids = {p['trackId'] for p in people}
        for tid in ids:
            self.peers[tid].update(ids - {tid})
        return people

    def person_detections(self, rgb, prepared):
        return [d for d in detect(session(1), rgb, prepared, .18, ['person'], person=True)
                if not self.contains('mirror', centre(d[0]))]

    def intermediate(self, rgb, t):
        if self.nearby:
            self.people(rgb, self.person_detections(rgb, prepare(rgb)), t, record=False)
            self.person_probes += 1
        else:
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

    def sample(self, rgb, t):
        reused, prepared = False, None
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
            prepared = prepare(rgb)
            all_dets = detect(session(0), rgb, prepared, self.config.confidence, ['dumbbell','weight_plate','barbell'])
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
        raw_people = [] if reused else self.person_detections(rgb, prepared)
        if reused:
            self.tracker.frame_id += 1
            people = []
        else:
            people = self.people(rgb, raw_people, t)
            coordinates = self.boxes or [(*np.min(self.polys['rackMain'],axis=0), *np.max(self.polys['rackMain'],axis=0))]
            approach = (min(b[0] for b in coordinates)-self.width*.09, min(b[1] for b in coordinates)-self.height*.09,
                        max(b[2] for b in coordinates)+self.width*.09, max(b[3] for b in coordinates)+self.height*.09)
            self.nearby = any(d[2]>=PERSON_CONF and intersection(approach,d[0]) for d in raw_people)
        equipment = [d for d in all_dets if d[1] != 'weight_plate' and not self.contains('mirror', centre(d[0]))]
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
                owners = [p for p in people if inside(p['box'], point)]
                for person in owners:
                    if not person['weak']:
                        person['carrying'] = True
                owner = owners[0] if len(owners) == 1 and not owners[0]['weak'] else None
                covered = any(inside(d[0],point) for d in raw_people)
                visible = owner is not None and t-self.last_visible.get(owner['trackId'],-math.inf) <= max(2*self.step,1)
                self.motion.update(key, box, matched.get(det), owner, covered, visible, t)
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
             slotPending=[bool(p) for p in self.pending], equipment=display, plates=plates,
             dumbbells=[d for d in display if d['cls']=='dumbbell'], barbellDets=[d for d in display if d['cls']=='barbell'],
             carryingIds=[p['trackId'] for p in people if p['carrying']], persons=people, carrierMode='person')
        result['displayEquipment'] = self.display_boxes(equipment, t, reused)
        if self.persistence.samples >= 3:
            result['rackPersistentCount'] = len(latest)+len(stale)+sum(d[1] != 'dumbbell' for d in in_zone)
        if observations is not None:
            result['slotObservations'] = observations
        return result

    def result(self):
        frames = self.frames
        if self.config.equipmentOnly:
            return dict(frames=frames, events=[])
        used = set()
        for transition in self.motion.events:
            x,y = transition['point']
            candidates = []
            for i, (slot, t, kind) in enumerate(self.flips):
                if i in used or kind != transition['kind'] or abs(t-transition['t']) > 5:
                    continue
                if transition['slot'] is not None:
                    eligible = slot == transition['slot']
                else:
                    l,top,r,b = self.boxes[slot]
                    margin = min(r-l,b-top)*.5
                    eligible = l-margin <= x <= r+margin and top-margin <= y <= b+margin
                if eligible:
                    candidates.append((i,slot))
            if len(candidates) == 1:
                i, transition['slot'] = candidates[0]
                used.add(i)
        events = score(self.motion.events, frames, self.tracks, self.config.graceSeconds)
        identities, labels = identities_for(self.tracks, self.galleries, self.peers)
        for event in events:
            event['identity'] = labels.get(event['trackId'])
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
            mergedGroups=sum(len(g['trackIds'])>1 for g in identities), minSlots=min(occupied), maxSlots=max(occupied),
            startSlots=occupied[0], endSlots=occupied[-1], slotFlips=self.confirmed)
        result = dict(frames=frames, tracks=sorted(self.tracks.values(),key=lambda row: row['trackId']), events=events,
            transitions=self.motion.events, identities=identities, trackIdentity=labels, diagnostics=diagnostics,
            log=[f'{len(frames)} backend samples. {starts} carry starts and {stops} carry stops.'],
            scoredPlus=plus, scoredMinus=minus, netPoints=plus-minus,
            pendingCount=sum(e['kind']=='PENDING' for e in events), unconfirmedCount=0,
            inconclusiveCount=sum(e['kind']=='RETURN' and not e['scored'] for e in events),
            rawTransitions=self.raw_changes, heldTransitions=self.confirmed)
        if self.boxes:
            result['physicalSlots'] = self.config.slotBoxes
        return result


def render_sample(rgb, frame, physical_boxes, destination):
    image = cv2.cvtColor(rgb, cv2.COLOR_RGB2BGR)
    for item in frame.get('equipment', frame.get('plates', [])):
        cv2.rectangle(image, (round(item['x0']),round(item['y0'])), (round(item['x1']),round(item['y1'])), (90,200,130), 2)
    for person in frame.get('persons', []):
        l,t,r,b = map(round, person['box'])
        color = (80,200,240) if person['carrying'] else (240,160,100)
        cv2.rectangle(image, (l,t), (r,b), color, 2)
        label = f"T{person['trackId']}" + (' CARRYING' if person['carrying'] else '')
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


def process_video(video_path, config=None, *, clip_dir=None, render_dir=None, progress=None,
                  preview=None, check_cancel=lambda: None):
    """Analyze presentation-clock samples. API and CLI share this entry point."""
    config = config or Config()
    source = Path(video_path).resolve(strict=True)
    started = time.monotonic()
    width,height,duration = probe(source)
    end = min(config.end or duration,duration)
    count = math.ceil((end-config.start)*config.sampleFps)
    if count <= 0:
        raise ValueError('The requested source window is empty.')
    state = VideoAnalysis(config,width,height)
    if render_dir is not None:
        render_dir = Path(render_dir)
        render_dir.mkdir(parents=True,exist_ok=True)
    cmd = ['ffmpeg','-nostdin','-v','error','-threads','2',*INPUT,'-ss',str(config.start),'-i',str(source),
           '-an','-vf',f'fps={config.sampleFps * state.subsamples}:start_time=0:round=up:eof_action=pass',
           '-frames:v',str((count-1)*state.subsamples+1),
           '-threads','1','-pix_fmt','rgb24','-f','rawvideo','-']
    decoder = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
    try:
        for sample in range((count-1)*state.subsamples+1):
            i, subtick = divmod(sample, state.subsamples)
            check_cancel()
            data = decoder.stdout.read(width * height * 3)
            if len(data) != width * height * 3:
                if not data and i == count - 1 and decoder.wait() == 0:
                    break
                raise RuntimeError(f'Video decode ended at sample {i + 1} of {count}.')
            t = config.start + i / config.sampleFps
            frame = np.frombuffer(data, np.uint8).reshape(height, width, 3)
            if subtick:
                state.intermediate(frame, t + subtick / (config.sampleFps * state.subsamples))
                continue
            row = state.sample(frame, t)
            state.frames.append(row)
            if preview is not None:
                # Publish pixels from the exact decoded sample used for this row.
                # The console draws this JPEG with the matching tracking overlay.
                ok, jpeg = cv2.imencode('.jpg', cv2.cvtColor(frame, cv2.COLOR_RGB2BGR),
                                        [cv2.IMWRITE_JPEG_QUALITY, 82])
                if not ok:
                    raise RuntimeError('Could not encode the analysis preview frame.')
                preview(i + 1, jpeg.tobytes())
            if render_dir is not None:
                destination = render_dir / f'f{i + 1:05d}.jpg'
                if destination.exists():
                    raise ValueError('Use a new render directory.')
                render_sample(frame, row, state.boxes, destination)
            if progress:
                progress(row, i + 1, count, state.skipped, time.monotonic() - started)
        if decoder.wait() != 0:
            raise RuntimeError('Video decoding failed.')
    finally:
        _shutdown_subprocess(decoder, close_stdout=True)
    if not state.frames:
        raise ValueError('The source contains no sampled frames.')
    result = state.result()
    result.update(width=width,height=height,duration=duration,sampleFps=config.sampleFps,
                  graceSeconds=config.graceSeconds, skipped=state.skipped, personProbes=state.person_probes)
    if config.evidence and clip_dir is not None and not state.skipped:
        clip_dir = Path(clip_dir)
        clip_dir.mkdir(parents=True, exist_ok=True)
        clips = {}
        result['evidenceErrors'] = []
        for index,event in enumerate(result['events']):
            if event['kind'] not in ('TAKE','RETURN','MISSING'):
                continue
            windows = event_windows(event,result['events'],end,config.graceSeconds)
            if not windows:
                continue
            key = tuple((w['start'],w['end']) for w in windows)
            event['windows'] = windows
            if key not in clips:
                filename = f'event-{index}.mp4'
                try:
                    encode_evidence(source,windows,clip_dir/filename,check_cancel)
                except InterruptedError:
                    raise
                except Exception:
                    logging.exception('Could not encode evidence for event %s', index)
                    (clip_dir/filename).unlink(missing_ok=True)
                    result['evidenceErrors'].append(index)
                    continue
                clips[key] = filename
            event['clip'] = clips[key]
    result['elapsedSeconds'] = round(time.monotonic()-started,3)
    return result
