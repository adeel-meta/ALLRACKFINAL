"""BoT-SORT with source-time retention and appearance checks after loss."""
from collections import deque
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
STRONG_REID_COSINE = .80
RECENT_VIEW_SECONDS = 3.0
VIEW_INTERVAL = .2
RECENT_VIEW_COUNT = 1 + math.ceil(RECENT_VIEW_SECONDS / VIEW_INTERVAL)
DISTANT_REID_COSINE = .70
PARTIAL_GRACE_SECONDS = .25


def upper_body_crop(part, body):
    """A shorter, top-aligned detection almost entirely inside a body."""
    height = body[3] - body[1]
    if part[3] - part[1] > .72 * height or abs(part[1] - body[1]) > .12 * height:
        return False
    width_inside = max(0, min(part[2], body[2]) - max(part[0], body[0]))
    height_inside = max(0, min(part[3], body[3]) - max(part[1], body[1]))
    return width_inside * height_inside >= .9 * (part[2] - part[0]) * (part[3] - part[1])


def lateral_step(previous, current):
    """Same standing height and foot level despite a sideways step."""
    h = max(1., previous[3] - previous[1])
    w = max(1., previous[2] - previous[0])
    return (.90*h <= current[3] - current[1] <= 1.10*h
            and .7*w <= current[2] - current[0] <= 1.35*w
            and abs(current[3] - previous[3]) <= .07*h
            and abs(current[0] + current[2] - previous[0] - previous[2]) <= .5*h)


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
        self.observed_steps = {}
        self.measured_boxes = {}
        self.motion_candidates = 0
        self.recent_features = {}
        self.current_seconds = None
        self.deferred_crops = 0
        self.lateral_candidates = 0
        self.weak_boxes = ()

    def retire_lost(self, ids):
        """An accepted handoff must not let the old track reclaim another box."""
        for track in self.lost_stracks:
            if track.track_id in ids:
                track.mark_removed()
                self.removed_stracks.append(track)
        self.lost_stracks = [track for track in self.lost_stracks if track.track_id not in ids]

    def _split_detections(self, results):
        high, low, mask_high, mask_low = super()._split_detections(results)
        self.weak_boxes = low.xyxy
        return high, low, mask_high, mask_low

    def _motion_support(self, tracks, detections, overlaps):
        """Check recent measured velocity when the Kalman box lags a walking person."""
        supported = np.zeros_like(overlaps, dtype=bool)
        if self.current_seconds is None or not detections:
            return supported
        for row, track in enumerate(tracks):
            tid = track.track_id
            if track.state != TrackState.Tracked or not track.is_activated or tid not in self.observed_steps:
                continue
            dt = self.current_seconds - self.last_seen_seconds[tid]
            interval, delta = self.observed_steps[tid]
            if not 0 < dt <= .4 or dt > 1.6 * interval:
                continue
            box = self.measured_boxes[tid]
            predicted = box + np.tile(delta * (dt / interval), 2)
            if any(lateral_step(box, weak) for weak in self.weak_boxes):
                continue
            candidates = [i for i, det in enumerate(detections)
                          if overlaps[row, i] >= .15 and lateral_step(box, det.xyxy)]
            if len(candidates) != 1:
                continue
            col = candidates[0]
            if np.delete(overlaps[:, col], row).max(initial=0) >= .25:
                continue
            projected = 1 - matching.iou_distance([predicted], [detections[col].xyxy])[0, 0]
            if projected >= .60 and projected > overlaps[row, col]:
                supported[row, col] = True
                overlaps[row, col] = projected
        return supported

    def get_dists(self, tracks, detections):
        self.association_candidates.extend(tracks)
        distances = super().get_dists(tracks, detections)
        # Compare every detection with every retained identity, including tracks
        # still marked Tracked on their first missed/large-motion frame. The
        # stock spatial gate is too restrictive for sampled (1 fps) footage.
        overlaps = 1.0 - matching.iou_distance(tracks, detections)
        motion = self._motion_support(tracks, detections, overlaps)
        similarities = np.full((len(tracks), len(detections)), -np.inf)
        features = []
        for detection in detections:
            feature = getattr(detection, "curr_feat", None)
            norm = np.linalg.norm(feature) if feature is not None else 0
            features.append(feature / norm if norm else None)
        for row, track in enumerate(tracks):
            gallery = self.identity_gallery.get(track.track_id, [])
            recent = [(box, view) for at, box, view in self.recent_features.get(track.track_id, ())
                      if self.current_seconds is not None and self.current_seconds - at <= RECENT_VIEW_SECONDS]
            # After occlusion the prediction can drift. Compare all recent
            # positions at once, using only views close to this detection.
            local = None
            if recent and detections and track.state == TrackState.Lost:
                local = matching.iou_distance([box for box, _ in recent],
                                              [det.xyxy for det in detections]) <= 1 - CONTINUATION_IOU
            for column, feature in enumerate(features):
                if feature is None or not gallery:
                    continue
                similarity = max(float(np.dot(feature, emb)) for _, emb in gallery)
                # Largest crops can all predate a turn or a change of posture.
                # A recent view is useful locally, never for distant re-entry.
                nearby = overlaps[row, column] >= CONTINUATION_IOU
                if (not nearby and len(recent) >= 4 and track.state == TrackState.Tracked
                        and .50 <= similarity < REID_THRESHOLD and overlaps[row, column] >= .40):
                    # With sparse samples a lateral step loses IoU quickly.
                    # Only use the local gallery when body height and feet agree.
                    old = self.last_boxes.get(track.track_id, track.xyxy)
                    new = detections[column].xyxy
                    height = max(old[3] - old[1], 1.)
                    nearby = (abs(new[3] - old[3]) <= .15 * height and
                              .9 * height <= new[3] - new[1] <= 1.15 * height)
                if recent and (local is not None or nearby):
                    for index, (_, view) in enumerate(recent):
                        if nearby or local[index, column]:
                            similarity = max(similarity, float(np.dot(feature, view)))
                if motion[row, column] and len(recent) >= 4 and similarity >= .35:
                    # A turn briefly weakens appearance. Keep the local match
                    # eligible, while retaining the competing-box margin below.
                    similarity = max(similarity, CONTINUATION_COSINE)
                    self.motion_candidates += 1
                similarities[row, column] = similarity
        # Reject implausible jumps before ranking competitors. A partial box
        # on a bystander can otherwise beat the true person's weaker detection
        # before BoT-SORT gets to the low-confidence association pass.
        costs = np.full_like(similarities, 1.0)
        plausible = similarities >= REID_THRESHOLD
        contested = (plausible.sum(axis=0) > 1) | (plausible.sum(axis=1)[:, None] > 1)
        for row, track in enumerate(tracks):
            reference = self.last_boxes.get(track.track_id, track.xyxy)
            scale = max(1.0, float(np.linalg.norm(reference[2:] - reference[:2])))
            elapsed = math.inf if self.current_seconds is None else (
                self.current_seconds - self.last_seen_seconds.get(track.track_id, -math.inf))
            for column, similarity in enumerate(similarities[row]):
                # Relax the predicted overlap requirement as motion uncertainty grows.
                if (elapsed <= BRIEF_LOSS_SECONDS and similarity < STRONG_REID_COSINE
                        and overlaps[row, column] < .45 - .4 * elapsed):
                    # A sideways step between sparse samples can halve the
                    # predicted IoU while leaving height and feet unchanged.
                    # Only relax the gate for an unambiguous full-body match.
                    box = detections[column].xyxy
                    if (track.state == TrackState.Tracked and track.is_activated
                            and .15 <= elapsed <= .4 and similarity >= REID_THRESHOLD
                            and overlaps[row, column] >= .30 and lateral_step(reference, box)
                            and not any(lateral_step(reference, weak) for weak in self.weak_boxes)
                            and not any(i != row and overlaps[i, column] >= .25
                                        for i in range(len(tracks)))
                            and not any(j != column and lateral_step(reference, det.xyxy)
                                        for j, det in enumerate(detections))):
                        self.lateral_candidates += 1
                    else:
                        distances[row, column] = 1.0
                        similarities[row, column] = -np.inf
                        continue
                if similarity < REID_THRESHOLD:
                    continue
                box = detections[column].xyxy
                displacement = np.linalg.norm((box[:2]+box[2:]-reference[:2]-reference[2:])/2) / scale
                if (track.state == TrackState.Lost and elapsed > RECENT_VIEW_SECONDS
                        and displacement > 1.0 and similarity < DISTANT_REID_COSINE):
                    similarities[row, column] = -np.inf
                    continue
                costs[row,column] = .75*(1-similarity) + .25*min(1., displacement)
                if (contested[row, column] and track.state == TrackState.Tracked
                        and track.is_activated and elapsed <= BRIEF_LOSS_SECONDS):
                    # At a crossing, distinguish a whole body from a bystander's
                    # torso or a merged box. Width varies more than height on turns.
                    old_w, old_h = np.maximum(reference[2:] - reference[:2], 1.)
                    width, height = np.maximum(box[2:] - box[:2], 1.)
                    # Ignore a one-axis change such as a turn or a squat.
                    if not ((height < .8 * old_h and width < .8 * old_w) or
                            (height > 1.25 * old_h and width > 1.25 * old_w)):
                        continue
                    change = (abs(math.log(height / old_h)) + .5 * abs(math.log(width / old_w))
                              + abs(box[3] - reference[3]) / old_h)
                    penalty = .28 * min(1., change)
                    costs[row, column] += penalty
                    distances[row, column] += penalty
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
        self._keep_local_continuations(tracks, detections, similarities, distances, overlaps)
        return distances

    def _keep_local_continuations(self, tracks, detections, similarities, distances, overlaps):
        """Keep a clear short-range match when appearance changes moderately."""
        if self.current_seconds is None or not tracks or not detections:
            return
        candidates = np.argwhere((similarities >= CONTINUATION_COSINE) & (similarities < REID_THRESHOLD))
        if not candidates.size:
            return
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
            # Confidence is already above the first-pass threshold. Preserve
            # a unique geometric continuation when score fusion alone would
            # reject a moderate-confidence box.
            distances[row, column] = 1.0 - overlap * max(score, .52)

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
            if state == TrackState.Lost and self.current_seconds is not None and pool:
                # A torso crop can also revive a long-absent lookalike before
                # the new-track check. Allow recently seen people to compete.
                dormant = [i for i, tr in enumerate(pool) if self.current_seconds -
                           self.last_seen_seconds.get(tr.track_id, -math.inf) > PARTIAL_GRACE_SECONDS]
                if dormant:
                    for col, detection in enumerate(observed):
                        if np.any(distances[dormant, col] <= self.args.match_thresh) and self._recent_partial(detection):
                            distances[dormant, col] = 1.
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
        results = args[0] if args else kwargs["results"]
        output = super().update(*args, **kwargs)
        for track in self.tracked_stracks:
            if track.end_frame != self.frame_id:
                continue
            if timestamp is not None:
                tid = track.track_id
                dt = timestamp - self.last_seen_seconds.get(tid, -math.inf)
                self.observed_steps.pop(tid, None)
                current = np.asarray(results.xyxy[int(track.idx)], dtype=np.float32).copy()
                if 0 < dt <= .4 and tid in self.measured_boxes:
                    delta = current - self.measured_boxes[tid]
                    self.observed_steps[tid] = (dt, (delta[:2] + delta[2:]) / 2)
                self.measured_boxes[tid] = current
                self.last_seen_seconds[tid] = timestamp
            box = track.xyxy
            self.last_boxes[track.track_id] = box.copy()
            if track.score < self.args.track_high_thresh:
                continue
            feature = getattr(track, "curr_feat", None)
            norm = np.linalg.norm(feature) if feature is not None else 0
            if not norm:
                continue
            if timestamp is not None:
                recent = self.recent_features.setdefault(track.track_id, deque(maxlen=RECENT_VIEW_COUNT))
                if not recent or timestamp - recent[-1][0] >= VIEW_INTERVAL - 1e-6:
                    recent.append((timestamp, box.copy(), feature.copy()/norm))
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
                self.observed_steps.pop(track_id, None)
                self.measured_boxes.pop(track_id, None)
                self.recent_features.pop(track_id, None)
        return output

    def _recent_partial(self, detection):
        """Give a briefly occluded body time to return before starting a torso ID."""
        feature = detection.curr_feat
        if self.current_seconds is None or feature is None:
            return False
        part = detection.xyxy
        for track in self.association_candidates:
            tid = track.track_id
            if (not track.is_activated or track.end_frame == self.frame_id or
                    not 0 < self.current_seconds - self.last_seen_seconds.get(tid, -math.inf) <= PARTIAL_GRACE_SECONDS):
                continue
            if not upper_body_crop(part, self.last_boxes[tid]):
                continue
            if any(float(view @ feature) >= CONTINUATION_COSINE
                   for _, view in self.identity_gallery.get(tid, ())):
                return True
        return False

    def _init_new_tracks(self, unmatched, detections, activated, refind):
        eligible = [index for index in unmatched if not self._recent_partial(detections[index])]
        self.deferred_crops += len(unmatched) - len(eligible)
        super()._init_new_tracks(eligible, detections, activated, refind)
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
