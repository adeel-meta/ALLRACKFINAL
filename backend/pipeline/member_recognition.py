"""Local member suggestions from enrolled portraits and independent face samples."""
from collections import defaultdict
import math
import os
from pathlib import Path
import re

import cv2
import numpy as np


ROOT = Path(__file__).resolve().parents[2]
PORTRAIT_FILE = re.compile(r'(front|left|right)-[a-f0-9-]{36}\.jpg')
MIN_SIMILARITY = .52
MIN_MARGIN = .10
MIN_SAMPLES = 3


def gallery_files(rows):
    """Accept only member IDs and stored portrait basenames across the proxy."""
    if not isinstance(rows, list):
        raise ValueError('Invalid member portrait gallery.')
    parsed = {}
    for row in rows:
        if not isinstance(row, dict) or type(row.get('id')) is not int or row['id'] <= 0:
            raise ValueError('Invalid member portrait gallery.')
        files = row.get('files')
        if (row['id'] in parsed or not isinstance(files, list) or not 1 <= len(files) <= 3 or
                any(not isinstance(file, str) or not PORTRAIT_FILE.fullmatch(file) for file in files)):
            raise ValueError('Invalid member portrait gallery.')
        parsed[row['id']] = files
    return parsed


def best_member(feature, templates):
    scores = sorted(((float(np.max(views @ feature)), member) for member, views in templates.items()),
                    reverse=True)
    if not scores or scores[0][0] < MIN_SIMILARITY:
        return None
    if len(scores) > 1 and scores[0][0] - scores[1][0] < MIN_MARGIN:
        return None
    return scores[0][1]


def consistent_member(votes, event_at):
    eligible = [(at, member) for at, member in votes if event_at - 12 <= at <= event_at + 5]
    members = {member for _, member in eligible}
    observations = {at for at, _ in eligible}
    if len(members) == 1 and len(observations) >= MIN_SAMPLES and max(observations) - min(observations) >= 2:
        return members.pop()
    return None


class MemberRecognition:
    def __init__(self, gallery):
        self.status = 'no-portraits'
        self.templates = {}
        self.votes = defaultdict(list)
        self.last_probe = -math.inf
        self.last_crop = {}
        if not gallery:
            return
        portrait_dir = Path(os.environ.get('ALLRACK_PORTRAIT_DIR',
                           ROOT / 'console-export' / 'data' / 'member-photos')).resolve()
        try:
            self.detector = cv2.FaceDetectorYN_create(str(ROOT / 'models/face_detection_yunet_2023mar.onnx'),
                                                       '', (320, 320), .9, .3, 256)
            self.recognizer = cv2.FaceRecognizerSF_create(str(ROOT / 'models/face_recognition_sface_2021dec.onnx'), '')
        except cv2.error:
            self.status = 'models-unavailable'
            return
        for member, files in gallery.items():
            features = []
            for name in files:
                portrait = portrait_dir / str(member) / name
                if not portrait.is_file() or not portrait.resolve().is_relative_to(portrait_dir):
                    continue
                image = cv2.imread(str(portrait))
                if image is None:
                    continue
                face = self.detect_one(image, min_width=60)
                if face is not None:
                    feature = self.embedding(image, face)
                    if feature is not None:
                        features.append(feature)
            if features:
                self.templates[member] = np.stack(features)
        self.status = 'ready' if self.templates else 'no-usable-portraits'

    def detect_one(self, bgr, *, min_width):
        height, width = bgr.shape[:2]
        if min(height, width) < min_width:
            return None
        try:
            self.detector.setInputSize((width, height))
            _, faces = self.detector.detect(bgr)
        except cv2.error:
            return None
        if faces is None or len(faces) != 1:
            return None
        face = faces[0]
        x, y, w, h = face[:4]
        if w < min_width or h < min_width or min(x, y) < 0 or x + w > width or y + h > height:
            return None
        return face

    def embedding(self, bgr, face):
        try:
            feature = self.recognizer.feature(self.recognizer.alignCrop(bgr, face)).reshape(-1)
        except cv2.error:
            return None
        norm = float(np.linalg.norm(feature))
        return feature / norm if norm > 0 and math.isfinite(norm) else None

    def observe(self, rgb, people, approach, at):
        if not self.templates or at - self.last_probe < 1 - 1e-6:
            return
        self.last_probe = at
        height, width = rgb.shape[:2]
        heads = {}
        for person in people:
            x0, y0, x1, y1 = person['box']
            heads[person['trackId']] = (max(0, math.floor(x0)), max(0, math.floor(y0)),
                min(width, math.ceil(x1)), min(height, math.ceil(y0 + .52 * (y1 - y0))))

        matched = defaultdict(list)
        for person in people:
            x0, y0, x1, y1 = person['box']
            if person['weak'] or x1 < approach[0] or x0 > approach[2] or y1 < approach[1] or y0 > approach[3]:
                continue
            tid = person['trackId']
            left, top, right, bottom = heads[tid]
            bgr = cv2.cvtColor(rgb[top:bottom, left:right], cv2.COLOR_RGB2BGR) if right > left and bottom > top else None
            if bgr is None:
                continue
            face = self.detect_one(bgr, min_width=44)
            if face is None:
                continue
            fx, fy, fw, fh = face[:4]
            eyes = sorted((float(face[4]), float(face[6])))
            span = eyes[1] - eyes[0]
            if span < .22 * fw or abs(face[5] - face[7]) > .18 * fh or not eyes[0] <= face[8] <= eyes[1]:
                continue
            cx, cy = left + fx + fw / 2, top + fy + fh / 2
            if sum(l <= cx <= r and t <= cy <= b for l, t, r, b in heads.values()) != 1:
                continue
            crop = bgr[int(fy):math.ceil(fy+fh), int(fx):math.ceil(fx+fw)]
            digest = hash(crop.tobytes())
            if self.last_crop.get(tid) == digest:
                continue
            self.last_crop[tid] = digest
            feature = self.embedding(bgr, face)
            member = best_member(feature, self.templates) if feature is not None else None
            if member is not None:
                matched[member].append(tid)
        for member, tids in matched.items():
            if len(tids) == 1:
                self.votes[tids[0]].append((at, member))

    def suggest(self, events):
        pickup_times = {event['takeId']: event['t'] for event in events if event['kind'] == 'TAKE'}
        suggested = 0
        for event in events:
            if event['kind'] not in ('TAKE', 'RETURN', 'MISSING') or event['trackId'] is None:
                continue
            at = pickup_times.get(event['takeId'], event['t']) if event['kind'] == 'MISSING' else event['t']
            member = consistent_member(self.votes.get(event['trackId'], ()), at)
            if member is not None:
                event['suggestedMemberId'] = member
                suggested += 1
        return dict(status=self.status, enrolledProfiles=len(self.templates), suggestedEvents=suggested)
