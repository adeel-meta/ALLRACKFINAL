"""BoT-SORT lifetime in sampled video seconds, with ReID required after loss."""
from copy import copy
import math

import numpy as np
from ultralytics.trackers.basetrack import TrackState
from ultralytics.trackers.bot_sort import BOTSORT

RETENTION_SECONDS = 60.0
REID_THRESHOLD = 0.55
GALLERY_SIZE = 5


class RetainedBoTSORT(BOTSORT):
    def __init__(self, args, sample_fps):
        args = copy(args)
        args.track_buffer = max(1, int(math.ceil(RETENTION_SECONDS * sample_fps)))
        super().__init__(args)
        # Ultralytics versions name this frame-count limit differently.
        self.max_frames_lost = args.track_buffer
        self.max_time_lost = args.track_buffer
        self.identity_gallery = {}
        self.gallery_last_seen = {}
        self.retention_frames = args.track_buffer
        self.appearance_conflicts = []
        self.association_candidates = []

    def get_dists(self, tracks, detections):
        self.association_candidates.extend(tracks)
        distances = super().get_dists(tracks, detections)
        for row, track in enumerate(tracks):
            if track.state != TrackState.Lost:
                continue
            gallery = self.identity_gallery.get(track.track_id, [])
            scores = []
            for detection in detections:
                feature = getattr(detection, "curr_feat", None)
                if feature is None or not gallery:
                    scores.append(-1.0)
                    continue
                norm = np.linalg.norm(feature)
                scores.append(max(float(np.dot(feature / norm, emb)) for _, emb in gallery) if norm else -1.0)
            for column, similarity in enumerate(scores):
                distances[row, column] = 1.0
                if similarity < REID_THRESHOLD:
                    a, b = track.xyxy, detections[column].xyxy
                    intersection = np.prod(np.maximum(0, np.minimum(a[2:], b[2:])-np.maximum(a[:2], b[:2])))
                    union = np.prod(a[2:]-a[:2])+np.prod(b[2:]-b[:2])-intersection
                    if similarity >= 0 and union > 0 and intersection/union > .85:
                        self.appearance_conflicts.append(detections[column])
                    continue
                # Prefer recovering the lost ID unless another lost track is almost as close.
                if any(other != column and score > similarity - .04 for other, score in enumerate(scores)):
                    continue
                competing = []
                for other in tracks:
                    if other is track or other.state != TrackState.Lost:
                        continue
                    feature = getattr(detections[column], "curr_feat", None)
                    norm = np.linalg.norm(feature) if feature is not None else 0
                    competing.extend(float(np.dot(feature / norm, emb))
                        for _, emb in self.identity_gallery.get(other.track_id, []) if norm)
                if competing and max(competing) > similarity - .04:
                    continue
                distances[row, column] = 1.0 - similarity
        return distances

    def update(self, *args, **kwargs):
        self.appearance_conflicts = []
        self.association_candidates = []
        # Expire before association. Some Ultralytics releases leave a removed
        # track in the lost pool for one extra update and can reactivate it by IoU.
        retained = []
        for track in self.lost_stracks:
            if track.state == TrackState.Removed or self.frame_id + 1 - track.end_frame > self.retention_frames:
                track.mark_removed()
                if track not in self.removed_stracks:
                    self.removed_stracks.append(track)
            else:
                retained.append(track)
        self.lost_stracks = retained
        output = super().update(*args, **kwargs)
        for track in self.tracked_stracks:
            if track.end_frame != self.frame_id:
                continue
            feature = getattr(track, "curr_feat", None)
            norm = np.linalg.norm(feature) if feature is not None else 0
            if not norm:
                continue
            box = track.xyxy
            area = max(0, box[2]-box[0]) * max(0, box[3]-box[1])
            gallery = self.identity_gallery.setdefault(track.track_id, [])
            gallery.append((area, feature.copy()/norm))
            gallery.sort(key=lambda entry: entry[0], reverse=True)
            del gallery[GALLERY_SIZE:]
            self.gallery_last_seen[track.track_id] = self.frame_id
        for track_id, last in list(self.gallery_last_seen.items()):
            if self.frame_id - last > self.retention_frames:
                self.gallery_last_seen.pop(track_id, None)
                self.identity_gallery.pop(track_id, None)
        return output

    def _format_output(self):
        # BoT-SORT's final IoU-only duplicate removal can otherwise discard
        # the new person in favour of an older, appearance-rejected lost track.
        active = {track.track_id for track in self.tracked_stracks}
        for candidate in self.appearance_conflicts + self.association_candidates:
            feature = getattr(candidate, "curr_feat", None)
            conflicts_match = feature is not None and any(
                getattr(other, "curr_feat", None) is not None and
                float(np.dot(feature, other.curr_feat)) >= REID_THRESHOLD
                for other in self.appearance_conflicts)
            if conflicts_match and candidate.track_id > 0 and candidate.track_id not in active and candidate.state == TrackState.Tracked and candidate.frame_id == self.frame_id:
                self.tracked_stracks.append(candidate)
                active.add(candidate.track_id)
        return super()._format_output()


def install_retained_botsort(sample_fps):
    # Only this running analysis process uses the adapted BoT-SORT factory.
    from ultralytics.trackers.track import TRACKER_MAP

    def factory(args, **kwargs):
        return RetainedBoTSORT(args, sample_fps)
    TRACKER_MAP["botsort"] = factory
