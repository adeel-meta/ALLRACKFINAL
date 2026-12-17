"""Session-only appearance evidence. Never assigns a member or modifies a score."""
from bisect import bisect_left, bisect_right
from collections import defaultdict, deque

import cv2
import numpy as np


class ViewGallery:
    """Keep distinct, temporally separated standing views without retaining images."""

    MAX_VIEWS = 32
    MIN_INTERVAL = .2
    MIN_MATCH = .83
    EVENT_MIN_MATCH = .78
    MARGIN = .035

    def __init__(self):
        self.views = defaultdict(list)
        self._profiles = {}

    def add(self, key, sample):
        self._profiles.pop(key, None)
        views = self.views[key]
        views.append(sample)
        if len(views) > self.MAX_VIEWS:
            # Evict the less reliable member of the most redundant pair.
            features = np.stack([view[0] for view in views])
            similarities = np.einsum('ik,jk->ij', features, features)
            np.fill_diagonal(similarities, -np.inf)
            a, b = np.unravel_index(similarities.argmax(), similarities.shape)
            views.pop(a if views[a][2] < views[b][2] else b)

    def take_views(self, key):
        self._profiles.pop(key, None)
        return self.views.pop(key)

    def profile(self, key):
        if key not in self._profiles:
            features, colours, _, ratios, textures = zip(*self.views[key])
            self._profiles[key] = (np.stack(features), np.stack(colours),
                                   np.asarray(ratios), np.stack(textures))
        return self._profiles[key]

    @classmethod
    def _compare(cls, first, second):
        votes = cls.votes(first, second)
        return sum(votes) / 3 if len(votes) == 3 else 0.

    @staticmethod
    def votes(first, second):
        """Best three disjoint pairs. A partial match can veto a new ID."""
        left, lc = first[:2]
        right, rc = second[:2]
        scores = np.einsum('ik,jk->ij', left, right)
        if scores.max() < .70:
            return []
        mismatch = np.abs(lc[:, None] - rc[None, :]).mean(axis=-1).max(axis=-1)
        scores[mismatch > 35] = -1
        if len(first) > 2:
            # Compare like poses. Ignore pixels outside the central clothing
            # patches, where a neighbour or the background often dominates.
            ratios = first[2][:, None] / second[2][None, :]
            texture = np.abs(first[3][:, None] - second[3][None, :]).max(axis=-1)
            scores[(ratios < .6) | (ratios > 1/.6) | (texture > 35)] = -1
        votes = []
        for _ in range(3):
            i, j = np.unravel_index(scores.argmax(), scores.shape)
            if scores[i, j] < .70:
                break
            votes.append(min(1., float(scores[i, j])))
            scores[i, :] = scores[:, j] = -1
        return votes


class IdentitySession(ViewGallery):
    """One in-memory person gallery shared only by sources in the same session."""

    def __init__(self):
        super().__init__()
        self.aliases = {}
        self.sample_owners = {}

    def canonical(self, label):
        while label in self.aliases:
            label = self.aliases[label]
        return label

    def add(self, label, sample, owner=None):
        previous = self.views[label][:]
        super().add(label, sample)
        retained = {id(item) for item in self.views[label]}
        for item in previous:
            if id(item) not in retained:
                self.sample_owners.pop(id(item), None)
        if owner is not None:
            self.sample_owners[id(sample)] = owner

    def move_track_views(self, owner, old_label, new_label):
        """Move retained samples of one track without moving its old P group."""
        old = self.views[old_label]
        moved = 0
        for sample in old[:]:
            if self.sample_owners.get(id(sample)) != owner:
                continue
            index = next(i for i, item in enumerate(old) if item is sample)
            old.pop(index)
            self.add(new_label, sample, owner=owner)
            moved += 1
        if moved:
            self._profiles.pop(old_label, None)
        return moved

    def allocate(self):
        label = f'P{len(self.views) + 1}'
        self.views[label] = []
        return label


class SessionViews(ViewGallery):
    """Source-local evidence for pending tracks and rack interaction review."""

    def __init__(self):
        super().__init__()
        self.last = {}
        self.pair_scores = {}
        # Bounded, in-memory event context. Only quantized descriptors and
        # two colours are kept, never crops or data from other sessions.
        self.timeline = deque(maxlen=32768)

    def observe(self, tid, t, box, confidence, feature, crop, *, session=None, identity=None, owner=None):
        width, height = box[2] - box[0], box[3] - box[1]
        if (feature is None or confidence < .55 or height < 50 or not crop.size or not .22 <= width / height <= .66
                or t - self.last.get(tid, -1) < self.MIN_INTERVAL - 1e-6):
            return
        if not np.isfinite(feature).all() or not np.any(feature):
            return
        # Reuse the detector's normalized embedding. Colour from the centre
        # of the torso and legs vetoes matches with different clothing.
        image = cv2.resize(crop, (16, 32), interpolation=cv2.INTER_AREA)
        patches = np.stack([image[y:y+6, 5:11] for y in (7, 19)])
        colours = np.median(patches, axis=(1, 2)).astype(np.float32)
        # Local contrast captures patterns even for garments with similar medians.
        texture = patches.astype(np.float32).mean(axis=-1).std(axis=(1, 2))
        sample = (feature, colours, confidence, width / height, texture)
        self.last[tid] = t
        packed = np.rint(feature * 127).astype(np.int8)
        self.timeline.append((t, tid, packed, colours))
        if identity is None:
            self.add(tid, sample)
        else:
            session.add(identity, sample, owner=owner)
        return True

    def event_links(self, events, peers, stats):
        """Compare people present around each end of a confirmed rack interaction."""
        self.pair_scores.clear()
        pickups = {e['takeId']: e for e in events if e.get('kind') == 'TAKE'
                   and e.get('confirmed') and e.get('takeId') is not None}
        pairs = [(pickups[e['takeId']], e) for e in events if e.get('kind') == 'RETURN'
                 and e.get('confirmed') and e.get('takeId') in pickups]
        links = {}
        if not pairs:
            return links
        windows = defaultdict(lambda: defaultdict(list))
        times = sorted({e['t'] for pair in pairs for e in pair})
        for t, tid, packed, colours in self.timeline:
            for at in times[bisect_left(times, t - 3):bisect_right(times, t + 3)]:
                v = packed.astype(np.float32)
                windows[at][tid].append((v / max(np.linalg.norm(v), 1e-6), colours))
        def profile(rows):
            return tuple(np.stack(values) for values in zip(*rows))

        for pickup, returned in pairs:
            a, b = pickup.get('trackId'), returned.get('trackId')
            if a is None or b is None or a == b or b in peers[a]:
                continue
            left, right = windows[pickup['t']], windows[returned['t']]
            if len(left[a]) < 3 or len(right[b]) < 3:
                continue
            first, last = profile(left[a]), profile(right[b])
            score = self._compare(first, last)
            if score:
                self.pair_scores[returned['takeId']] = round(min(1., score), 4)
            if score < self.EVENT_MIN_MATCH:
                continue
            # Compare against bystanders too. The same vacancy alone gives
            # no information about who brought the weight back.
            rivals = [self._compare(profile(rows), last) for tid, rows in left.items()
                      if tid != a and len(rows) >= 3]
            rivals += [self._compare(first, profile(rows)) for tid, rows in right.items()
                       if tid != b and len(rows) >= 3]
            if score - max(rivals, default=0) < self.MARGIN:
                if stats is not None:
                    stats['ambiguousActorPairs'] = stats.get('ambiguousActorPairs', 0) + 1
                continue
            links[tuple(sorted((a, b)))] = score
        return links

    def similarity(self, a, b):
        """Three distinct pairs must agree. One accidental near-duplicate cannot win."""
        if min(len(self.views.get(a, ())), len(self.views.get(b, ()))) < 3:
            return 0.
        return self._compare(self.profile(a), self.profile(b))


class SessionMatcher:
    """Resolve new tracks against people, keeping camera coordinates source-local."""

    def __init__(self, session=None):
        self.session = session if session is not None else IdentitySession()
        self.owner = object()
        self.views = SessionViews()
        self.labels = {}
        self.peers = defaultdict(set)
        self.matches = {}
        self.first = {}
        self.motion = {}
        self.last_track = {}

    def observe(self, tid, t, box, confidence, feature, crop):
        return self.views.observe(tid, t, box, confidence, feature, crop,
                                  session=self.session, identity=self.labels.get(tid),
                                  owner=(self.owner, tid))

    def _record_position(self, person, t):
        tid, box = person['trackId'], person['box']
        centre = np.array([(box[0] + box[2]) / 2, (box[1] + box[3]) / 2])
        height = max(1, box[3] - box[1])
        self.first.setdefault(tid, (t, centre, height))
        previous = self.motion.get(tid)
        velocity = np.zeros(2)
        if previous and 0 < t - previous[0] <= 1:
            velocity = (centre - previous[1]) / (t - previous[0])
        self.motion[tid] = t, centre, height, velocity

    def _plausible(self, tid, label):
        old = self.last_track.get(label)
        if old is None:
            return True  # No coordinate or clock comparison between cameras.
        start, centre, height = self.first[tid]
        last, position, scale, velocity = self.motion[old]
        gap = start - last
        if gap <= 0:
            return False
        if gap > 1:
            return True
        # Gate implausible jumps only across a brief tracking interruption.
        predicted = position + velocity * min(gap, .4)
        return np.linalg.norm(centre - predicted) <= max(scale, height) * (.65 + gap)

    def update(self, people, t, observed):
        """Resolve a whole frame together, so detection order cannot break ties.

        Return superseded track IDs to retire from this camera's lost pool.
        """
        visible = {p['trackId'] for p in people}
        for person in people:
            tid = person['trackId']
            self.peers[tid].update(visible - {tid})
            self._record_position(person, t)

        # Only fresh, sufficiently separated views can resolve a pending track.
        pending = [tid for tid in visible if tid in self.views.views]
        ready = sorted(tid for tid in pending if tid in observed and len(self.views.views[tid]) >= 3)
        retired = set()
        if ready:
            # A second recent arrival with just one good view can already
            # contest an identity, even before it is eligible to claim it.
            scores = {}
            evidence = {}
            for tid in pending:
                forbidden = {self.session.canonical(self.labels[other]) for other in self.peers[tid]
                             if other in self.labels}
                profile = self.views.profile(tid)
                scores[tid] = {}
                for label in self.session.views:
                    if not self.session.views[label]:
                        continue
                    canonical = self.session.canonical(label)
                    if canonical in forbidden:
                        continue
                    votes = self.views.votes(profile, self.session.profile(label))
                    if votes:
                        similarity = sum(votes) / len(votes)
                        if similarity > scores[tid].get(canonical, 0.):
                            evidence[tid, canonical] = votes
                            scores[tid][canonical] = similarity

            for tid in ready:
                candidates = scores[tid]
                best = max(candidates, key=candidates.get, default=None)
                similarity = candidates.get(best, 0.)
                if not similarity:
                    # No plausible old identity. Co-visible new people receive
                    # distinct labels even when they wear identical clothing.
                    label = self.session.allocate()
                else:
                    rival = max((v for k, v in candidates.items() if k != best), default=0.)
                    other = max((row.get(best, 0.) for k, row in scores.items() if k != tid), default=0.)
                    votes = evidence[tid, best]
                    margin = similarity - max(rival, other)
                    if len(votes) < 3 or margin < self.views.MARGIN or not self._plausible(tid, best):
                        continue
                    # A turn can weaken the average. Accept only if one pair
                    # clears the strong threshold, all three clear the event
                    # threshold and the lead over competitors is twice as wide.
                    if similarity < self.views.MIN_MATCH and not (
                            max(votes) >= self.views.MIN_MATCH and min(votes) >= self.views.EVENT_MIN_MATCH
                            and margin >= 2 * self.views.MARGIN):
                        continue
                    label = best
                    self.matches[tid] = similarity
                    if label in self.last_track:
                        retired.add(self.last_track[label])
                self.labels[tid] = label
                self.last_track[label] = tid
                for sample in self.views.take_views(tid):
                    self.session.add(label, sample, owner=(self.owner, tid))
        for person in people:
            person['identity'] = self.labels.get(person['trackId'])
        return retired

    def reconcile_event_links(self, links):
        """Join a uniquely supported pickup and return after the full run.

        A rack vacancy alone never supplies an identity link. The caller
        passes only links that survived the appearance and bystander checks.
        Keep raw track scores and IDs intact for review.
        """
        accepted = 0
        for (a, b), similarity in sorted(links.items(), key=lambda row: -row[1]):
            if a not in self.labels or b not in self.labels:
                continue
            left_label = self.session.canonical(self.labels[a])
            right_label = self.session.canonical(self.labels[b])
            if left_label == right_label:
                accepted += 1
                continue
            left = {tid for tid, label in self.labels.items() if self.session.canonical(label) == left_label}
            right = {tid for tid, label in self.labels.items() if self.session.canonical(label) == right_label}
            group_conflict = (any(self.peers[tid] & right for tid in left)
                              or any(self.peers[tid] & left for tid in right))
            if group_conflict:
                # A provisional P group can contain a wrong appearance join.
                # The event actor may still safely join the pickup identity
                # when that track itself never appeared beside its members.
                if self.peers[b] & left or any(b in self.peers[tid] for tid in left):
                    continue
                self.session.move_track_views((self.owner, b), right_label, left_label)
                self.labels[b] = left_label
                if self.last_track.get(right_label) == b:
                    self.last_track.pop(right_label)
                self.last_track[left_label] = b
                self.matches[b] = max(self.matches.get(b, 0.), similarity)
                accepted += 1
                continue
            # P-numbers are allocated across the whole shared session. Keep
            # the older number even when this camera first saw it later.
            keep, replaced = sorted((left_label, right_label), key=lambda label: int(label[1:]))
            self.session.aliases[replaced] = keep
            for tid in left | right:
                self.labels[tid] = keep
            self.matches[b] = max(self.matches.get(b, 0.), similarity)
            accepted += 1
        return accepted
