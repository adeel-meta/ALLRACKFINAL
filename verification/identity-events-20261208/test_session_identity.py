"""Identity evidence must not transfer points between the taker and returner."""
from collections import defaultdict
from unittest import TestCase
from unittest.mock import patch

import numpy as np

from backend.pipeline.all_rack_pipeline import (Config, VideoAnalysis, identities_for,
                                                 suppress_partial_people)
from backend.pipeline.session_identity import SessionViews


class SessionIdentityTests(TestCase):
    def setUp(self):
        self.registry = SessionViews()
        self.tracks = {}
        self.galleries = defaultdict(list)
        self.peers = defaultdict(set)
        self.stats = {}
        self.events = [dict(kind='TAKE', takeId=3, t=15, trackId=4, confirmed=True, points=0),
                       dict(kind='RETURN', takeId=3, t=480, trackId=8, confirmed=True, points=1)]

    def observe(self, tid, t, vector=(1., 0.), colour=70, count=5):
        self.tracks[tid] = dict(firstT=t-1, lastT=t+4, frames=25, score=int(tid == 8), carryingFrames=0)
        for i in range(count):
            v = np.array(vector, np.float32)
            self.galleries[tid].append((1, v))
            self.registry.observe(tid, t + i * .3, (10, 20, 70, 170), .9, v,
                                  np.full((150, 60, 3), colour, np.uint8))

    def group(self):
        return identities_for(self.tracks, self.galleries, self.peers, self.registry, self.stats, self.events)

    def test_same_actor_after_long_gap_preserves_raw_tracks_and_points(self):
        self.observe(4, 15)
        self.observe(8, 480)
        groups, ids = self.group()
        self.assertEqual(ids[4], ids[8])
        self.assertEqual(groups[0]['score'], 1)
        self.assertEqual(self.stats['eventIdentityLinks'], 1)
        self.assertEqual([(e['trackId'], e['points']) for e in self.events], [(4, 0), (8, 1)])

    def test_different_returner_keeps_credit_even_when_return_is_soon(self):
        self.events[1]['t'] = 35
        self.observe(4, 15)
        self.observe(8, 35, colour=200)
        groups, ids = self.group()
        self.assertNotEqual(ids[4], ids[8])
        self.assertEqual([g['score'] for g in groups], [0, 1])

    def test_lookalike_in_event_window_prevents_link(self):
        self.observe(4, 15)
        self.observe(8, 480)
        self.observe(9, 480)
        self.peers[8].add(9)
        _, ids = self.group()
        self.assertNotEqual(ids[4], ids[8])
        self.assertEqual(self.stats['ambiguousActorPairs'], 1)

    def test_simultaneous_tracks_are_never_stitched(self):
        self.observe(4, 15)
        self.observe(8, 480)
        self.peers[4].add(8)
        _, ids = self.group()
        self.assertNotEqual(ids[4], ids[8])

    def test_single_view_or_unrelated_appearance_cannot_resolve_actor(self):
        self.observe(4, 15)
        self.observe(8, 480, count=1)
        self.observe(8, 481, vector=(0., 1.))
        _, ids = self.group()
        self.assertNotEqual(ids[4], ids[8])

    def test_non_event_session_links_require_unique_match(self):
        self.events = []
        self.observe(4, 10, count=60)
        self.observe(8, 420)
        self.assertEqual(len(self.registry.views[4]), self.registry.MAX_VIEWS)
        self.assertEqual(len(self.group()[0]), 1)
        self.observe(9, 420)
        self.assertEqual(len(self.group()[0]), 3)

    def test_two_partial_detections_inside_a_combined_box(self):
        left, right = (0, 40, 90, 155), (85, 0, 150, 165)
        combined = (10, 0, 150, 165)
        detections = [(box, 'person', score) for box, score in
                      [(left, .33), (right, .72), (combined, .63)]]
        self.assertEqual(suppress_partial_people(detections, [left, right]), detections[:2])
        self.assertEqual(suppress_partial_people(detections[1:], [left, right]), detections[1:])

    def test_reuse_requires_identical_pixels_and_still_updates_tracker(self):
        state = VideoAnalysis(Config(cam04SlotAppearance=False), 320, 240)
        frame = np.zeros((240, 320, 3), dtype=np.uint8)
        detections = [((10, 20, 70, 170), 'person', .9)]
        with patch('backend.pipeline.all_rack_pipeline.embedding',
                   return_value=np.array([1., 0.], np.float32)) as embed:
            state.people(frame, detections, 0)
            state.people(frame, detections, .2)
            frame[40, 50] = 23
            state.people(frame, detections, .4)
        self.assertEqual(embed.call_count, 2)
        self.assertEqual(state.tracking_stats['appearanceCacheHits'], 1)
        self.assertEqual(state.tracking_stats['personUpdates'], 3)

    def test_handoff_review_covers_one_missing_sample_and_a_step(self):
        state = VideoAnalysis(Config(cam04SlotAppearance=False), 320, 240)
        state.record_handoffs([dict(trackId=1, box=(0, 0, 80, 200))], 1)
        state.record_handoffs([], 1.2)
        state.record_handoffs([dict(trackId=2, box=(40, 0, 120, 200))], 1.4)
        self.assertEqual(state.handoff_examples, [dict(t=1.4, previousId=1, nextId=2)])
