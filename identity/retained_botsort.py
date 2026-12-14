"""BoT-SORT with source-time retention and appearance checks after loss."""
from copy import copy
import math

import numpy as np
from ultralytics.trackers.basetrack import TrackState
from ultralytics.trackers.bot_sort import BOTSORT
from ultralytics.trackers.utils import matching

RETENTION_SECONDS = 60.0
REID_THRESHOLD = 0.55
GALLERY_SIZE = 5
CONTINUATION_IOU = 0.50
CONTINUATION_MARGIN = 0.20
CONTINUATION_COSINE = 0.40
CONTINUATION_SECONDS = 1.0
BRIEF_LOSS_SECONDS = .5
BRIEF_LOSS_IOU = .60


class RetainedBoTSORT(BOTSORT):
    def __init__(self, args, sample_fps, *, timestamp_retention=False):
        args = copy(args)
        args.track_buffer = max(1, int(math.ceil(RETENTION_SECONDS * sample_fps)))
        super().__init__(args)
        # Ultralytics versions name this frame-count limit differently.
        # Native detections can have variable intervals. Expire those tracks
        # by source time even when extra updates fill the sampled-frame buffer.
        self.timestamp_retention = timestamp_retention
        self.max_frames_lost = math.inf if timestamp_retention else args.track_buffer
        self.max_time_lost = self.max_frames_lost
        self.identity_gallery = {}
        self.gallery_last_seen = {}
        self.association_candidates = []
        self.last_seen_seconds = {}
        self.last_boxes = {}
        self.current_seconds = None

    def get_dists(self, tracks, detections):
        self.association_candidates.extend(tracks)
        distances = super().get_dists(tracks, detections)
        # Compare every detection with every retained identity, including tracks
        # still marked Tracked on their first missed/large-motion frame. The
        # stock spatial gate is too restrictive for sampled (1 fps) footage.
        similarities = np.full((len(tracks), len(detections)), -np.inf)
        for row, track in enumerate(tracks):
            gallery = self.identity_gallery.get(track.track_id, [])
            for column, detection in enumerate(detections):
                feature = getattr(detection, "curr_feat", None)
                norm = np.linalg.norm(feature) if feature is not None else 0
                if norm and gallery:
                    similarities[row, column] = max(float(np.dot(feature / norm, emb)) for _, emb in gallery)
        # Geometry resolves look-alike candidates but is not a hard proximity
        # gate. Hungarian assignment below BoT-SORT's get_dists evaluates the
        # entire matrix, so an already assigned person cannot steal another ID.
        costs = np.full_like(similarities, 1.0)
        for row, track in enumerate(tracks):
            reference = self.last_boxes.get(track.track_id, track.xyxy)
            scale = max(1.0, float(np.linalg.norm(reference[2:] - reference[:2])))
            for column, similarity in enumerate(similarities[row]):
                if similarity < REID_THRESHOLD:
                    continue
                box = detections[column].xyxy
                displacement = np.linalg.norm((box[:2]+box[2:]-reference[:2]-reference[2:])/2) / scale
                costs[row,column] = .75*(1-similarity) + .25*min(1., displacement)
        for row, track in enumerate(tracks):
            for column, similarity in enumerate(similarities[row]):
                if track.state == TrackState.Lost:
                    distances[row,column] = 1.0
                if similarity < REID_THRESHOLD:
                    if np.isfinite(similarity):
                        distances[row,column] = 1.0
                    continue
                cost = costs[row,column]
                competitors = np.delete(costs[:,column],row)
                # A returning detection must have a uniquely better identity.
                # One-to-one assignment still resolves competing detections;
                # indistinguishable identities remain unresolved, never forced.
                ambiguous = len(competitors) and competitors.min() <= cost + .04
                if not ambiguous:
                    distances[row,column] = min(distances[row,column], cost)
        self._keep_local_continuations(tracks, detections, similarities, distances)
        return distances

    def _keep_local_continuations(self, tracks, detections, similarities, distances):
        """Keep a clear short-range match when appearance changes moderately."""
        if self.current_seconds is None or not tracks or not detections:
            return
        candidates = np.argwhere((similarities >= CONTINUATION_COSINE) & (similarities < REID_THRESHOLD))
        if not candidates.size:
            return
        overlaps = 1.0 - matching.iou_distance(tracks, detections)
        for row, column in candidates:
            track = tracks[row]
            last_seen = self.last_seen_seconds.get(track.track_id, -math.inf)
            if (track.state != TrackState.Tracked or not track.is_activated or
                    not 0 < self.current_seconds - last_seen <= CONTINUATION_SECONDS):
                continue
            overlap = overlaps[row, column]
            if overlap < CONTINUATION_IOU:
                continue
            track_alternative = np.delete(overlaps[:, column], row).max(initial=0)
            detection_alternative = np.delete(overlaps[row], column).max(initial=0)
            if overlap - max(track_alternative, detection_alternative) < CONTINUATION_MARGIN:
                continue
            score = detections[column].score if self.args.fuse_score else 1.0
            distances[row, column] = 1.0 - overlap * score

    def _first_association(self, strack_pool, detections, activated, refind):
        # Keep a currently visible identity before considering dormant IDs.
        # Otherwise an old seated track can steal a walking person's detection
        # solely because their new box overlaps the seated track's old position.
        remaining_tracks = list(range(len(strack_pool)))
        remaining_detections = list(range(len(detections)))
        for state in (TrackState.Tracked, TrackState.Lost):
            indices = [i for i in remaining_tracks if strack_pool[i].state == state]
            pool = [strack_pool[i] for i in indices]
            observed = [detections[i] for i in remaining_detections]
            distances = self.get_dists(pool, observed)
            pairs, _, _ = matching.linear_assignment(distances, thresh=self.args.match_thresh)
            self._apply_matches(pairs, pool, observed, activated, refind)
            matched_tracks = {indices[int(row)] for row, _ in pairs}
            matched_detections = {remaining_detections[int(col)] for _, col in pairs}
            remaining_tracks = [i for i in remaining_tracks if i not in matched_tracks]
            remaining_detections = [i for i in remaining_detections if i not in matched_detections]

        # Try a stricter spatial continuation only after ordinary appearance
        # matching, so it cannot steal a detection from a stronger match.
        matches = self._brief_loss_matches(strack_pool, detections, remaining_tracks, remaining_detections)
        if matches:
            self._apply_matches(matches, strack_pool, detections, activated, refind)
            claimed_tracks, claimed_detections = map(set, zip(*matches))
            remaining_tracks = [i for i in remaining_tracks if i not in claimed_tracks]
            remaining_detections = [i for i in remaining_detections if i not in claimed_detections]
        return remaining_tracks, remaining_detections

    def _brief_loss_matches(self, pool, detections, remaining_tracks, remaining_detections):
        if self.current_seconds is None or not remaining_tracks or not remaining_detections:
            return []
        # Include competitors even if a strong match claimed them already. A
        # weak reacquisition is unsafe when two people occupy the same space.
        recent = {track.track_id: self.last_boxes.get(track.track_id, track.xyxy)
                  for track in self.association_candidates
                  if self.current_seconds - self.last_seen_seconds.get(track.track_id, -math.inf) <= BRIEF_LOSS_SECONDS}
        candidates = [(i, pool[i]) for i in remaining_tracks
                      if pool[i].state == TrackState.Lost and pool[i].is_activated and pool[i].track_id in recent]
        if not candidates:
            return []
        indices = {track_id: row for row, track_id in enumerate(recent)}
        overlaps = 1 - matching.iou_distance(list(recent.values()), [det.xyxy for det in detections])
        matches = []
        for index, track in candidates:
            row = indices[track.track_id]
            gallery = self.identity_gallery.get(track.track_id, [])
            if not gallery:
                continue
            for column in remaining_detections:
                overlap = overlaps[row, column]
                if overlap < BRIEF_LOSS_IOU:
                    continue
                competing_person = np.delete(overlaps[:, column], row).max(initial=0)
                competing_detection = np.delete(overlaps[row], column).max(initial=0)
                if overlap - max(competing_person, competing_detection) < CONTINUATION_MARGIN:
                    continue
                feature = detections[column].curr_feat
                if feature is None:
                    continue
                norm = np.linalg.norm(feature)
                similarity = max(float(np.dot(feature / norm, emb)) for _, emb in gallery) if norm else -math.inf
                if CONTINUATION_COSINE <= similarity < REID_THRESHOLD:
                    matches.append((index, column))
        # The two geometry margins above make eligible pairs one-to-one.
        return matches

    def update(self, *args, timestamp=None, **kwargs):
        if self.timestamp_retention and timestamp is None:
            raise ValueError("Native tracker updates require source timestamps")
        if timestamp is not None:
            timestamp = float(timestamp)
            if not math.isfinite(timestamp) or (self.current_seconds is not None and timestamp < self.current_seconds):
                raise ValueError("Tracker timestamps must be finite and monotonic")
        self.current_seconds = timestamp
        self.association_candidates = list(self.tracked_stracks) + list(self.lost_stracks)
        # Expire before association. Some Ultralytics releases leave a removed
        # track in the lost pool for one extra update and can reactivate it by IoU.
        if timestamp is not None:
            for track in self.tracked_stracks:
                if timestamp - self.last_seen_seconds.get(track.track_id, timestamp) > RETENTION_SECONDS:
                    track.mark_removed()
                    self.removed_stracks.append(track)
            self.tracked_stracks = [track for track in self.tracked_stracks if track.state != TrackState.Removed]
        retained = []
        for track in self.lost_stracks:
            if track.state == TrackState.Removed or self.frame_id + 1 - track.end_frame > self.max_frames_lost or (
                    timestamp is not None and timestamp - self.last_seen_seconds.get(track.track_id, timestamp) > RETENTION_SECONDS):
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
            if timestamp is not None:
                self.last_seen_seconds[track.track_id] = timestamp
            feature = getattr(track, "curr_feat", None)
            norm = np.linalg.norm(feature) if feature is not None else 0
            if not norm:
                continue
            box = track.xyxy
            self.last_boxes[track.track_id] = box.copy()
            area = max(0, box[2]-box[0]) * max(0, box[3]-box[1])
            gallery = self.identity_gallery.setdefault(track.track_id, [])
            gallery.append((area, feature.copy()/norm))
            gallery.sort(key=lambda entry: entry[0], reverse=True)
            del gallery[GALLERY_SIZE:]
            self.gallery_last_seen[track.track_id] = self.frame_id
        for track_id, last in list(self.gallery_last_seen.items()):
            if self.frame_id - last > self.max_frames_lost or (
                    self.timestamp_retention and timestamp - self.last_seen_seconds[track_id] > RETENTION_SECONDS):
                self.gallery_last_seen.pop(track_id, None)
                self.identity_gallery.pop(track_id, None)
                self.last_seen_seconds.pop(track_id, None)
                self.last_boxes.pop(track_id, None)
        return output

    def _init_new_tracks(self, unmatched, detections, activated, refind):
        super()._init_new_tracks(unmatched, detections, activated, refind)
        # Include newly-created (not-yet-confirmed) people before the IoU-only
        # active/lost cleanup, or a different person in the same spot disappears.
        self.association_candidates.extend(activated)

    def _format_output(self):
        # Ultralytics deduplicates active/lost pools by IoU alone. Two different
        # people crossing must not destroy either retained identity. Preserve
        # confirmed candidates until expiry; association remains one-to-one.
        active = {track.track_id for track in self.tracked_stracks}
        lost = {track.track_id for track in self.lost_stracks}
        for candidate in self.association_candidates:
            if candidate.track_id in active:
                continue
            if candidate.state == TrackState.Tracked and candidate.end_frame == self.frame_id:
                self.tracked_stracks.append(candidate)
                active.add(candidate.track_id)
            elif candidate.is_activated and candidate.state == TrackState.Lost and candidate.track_id not in lost and \
                    self.frame_id - candidate.end_frame <= self.max_frames_lost and (
                        self.current_seconds is None or self.current_seconds -
                        self.last_seen_seconds.get(candidate.track_id, self.current_seconds) <= RETENTION_SECONDS):
                self.lost_stracks.append(candidate)
                lost.add(candidate.track_id)
        self.lost_stracks = [track for track in self.lost_stracks if track.track_id not in active]
        return super()._format_output()


def install_retained_botsort(sample_fps):
    # Only this running analysis process uses the adapted BoT-SORT factory.
    from ultralytics.trackers.track import TRACKER_MAP

    def factory(args, **kwargs):
        return RetainedBoTSORT(args, sample_fps)
    TRACKER_MAP["botsort"] = factory
