"""Live, report and cross-camera continuity without member or score reassignment."""
import json
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase
from unittest.mock import patch

import numpy as np

from backend.marked_video import mark_file
from backend.pipeline.all_rack_pipeline import Config, VideoAnalysis, preview_person_tracks
from backend.pipeline.session_identity import IdentitySession, SessionMatcher


class PersistentPeople(TestCase):
    def setUp(self):
        self.session = IdentitySession()
        self.camera = SessionMatcher(self.session)
        self.crop = np.full((160, 64, 3), 105, np.uint8)
        self.features = np.eye(8, dtype=np.float32)

    def show(self, t, tracks, *, count=3, crop=None, start=0, width=64):
        for i in range(count):
            people, observed = [], set()
            for j, (tid, vector) in enumerate(tracks.items()):
                left = start + j * 80
                box = (left, 0, left + width, 160)
                people.append(dict(trackId=tid, box=box))
                if self.camera.observe(tid, t + i * .2, box, .9, vector,
                                       self.crop if crop is None else crop):
                    observed.add(tid)
            self.camera.update(people, t + i * .2, observed)
        return [p['identity'] for p in people]

    def test_p6_survives_multiple_returns_and_camera_local_track_id_reuse(self):
        self.assertEqual(self.show(0, {i+1: v for i, v in enumerate(self.features[:6])}),
                         ['P1', 'P2', 'P3', 'P4', 'P5', 'P6'])
        self.camera.update([], 1, set())
        self.assertEqual(self.show(301, {19: self.features[5]}, count=2), [None])
        self.assertEqual(self.show(301.4, {19: self.features[5]}, count=1), ['P6'])
        self.assertEqual(self.show(3900, {32: self.features[5]}, start=900), ['P6'])
        self.assertEqual(self.camera.labels[6], 'P6')
        self.camera = SessionMatcher(self.session)
        self.assertEqual(self.show(0, {1: self.features[5]}, start=2000), ['P6'])
        self.assertEqual(self.show(14, {32: self.features[6]}), ['P7'])
        self.camera = SessionMatcher()
        self.assertEqual(self.show(0, {1: self.features[5]}), ['P1'])

    def test_near_tie_between_people_stays_pending_even_after_many_views(self):
        same = self.features[0]
        self.assertEqual(self.show(0, {2: same, 3: same}), ['P1', 'P2'])
        self.assertEqual(self.show(300, {19: same}, count=40), [None])
        self.assertNotIn(19, self.camera.labels)
        self.assertEqual(len(self.session.views), 2)

    def test_simultaneous_competitors_cannot_claim_the_same_absent_person(self):
        same = self.features[0]
        self.show(0, {6: same})
        self.assertEqual(self.show(300, {22: same, 19: same}), [None, None])
        self.assertEqual(self.show(400, {19: same}), ['P1'])
        self.assertEqual(self.show(500, {22: same}), ['P2'])

    def test_later_arrival_contests_the_same_absent_identity(self):
        same = self.features[0]
        self.show(0, {1: same})
        self.show(300, {19: same}, count=2)
        self.assertEqual(self.show(300.4, {19: same, 22: same}, count=1), [None, None])

    def test_one_plausible_angle_prevents_premature_new_person(self):
        a, b = self.features[:2]
        self.show(0, {1: a})
        self.show(300, {6: b}, count=2)
        self.assertEqual(self.show(300.4, {6: .75*a + np.sqrt(1 - .75**2)*b}, count=1), [None])
        self.assertEqual(len(self.session.views), 1)
        self.assertEqual(self.show(301, {6: a}), ['P1'])

    def test_turn_needs_three_consistent_pairs_and_a_clear_lead(self):
        a, b, c = self.features[:3]
        for rival in (False, True):
            with self.subTest(rival=rival):
                self.camera = SessionMatcher()
                candidates = {1: a}
                if rival:
                    candidates[2] = .94*a + np.sqrt(1-.94**2)*c
                self.show(0, candidates)
                for i, value in enumerate((.85, .79, .79)):
                    labels = self.show(300 + i, {6: value*a + np.sqrt(1-value**2)*b}, count=1)
                self.assertEqual(labels, [None if rival else 'P1'])

    def test_borderline_match_can_resolve_with_more_views(self):
        a, b = self.features[:2]
        self.show(0, {1: a})
        self.assertEqual(self.show(300, {7: .8*a + .6*b}), [None])
        self.assertEqual(self.show(301, {7: a}), ['P1'])
        self.assertEqual(self.show(302, {7: b}, count=40), ['P1'])
        self.assertLessEqual(len(self.session.views['P1']), self.session.MAX_VIEWS)
        self.assertEqual(self.show(600, {8: b}), ['P1'])

    def test_recent_impossible_jump_does_not_use_old_position_on_other_cameras(self):
        self.show(0, {1: self.features[0]})
        self.assertEqual(self.show(.6, {2: self.features[0]}, start=900), [None])
        self.camera = SessionMatcher(self.session)
        self.assertEqual(self.show(.6, {2: self.features[0]}, start=900), ['P1'])

    def test_colour_texture_and_body_shape_veto_incompatible_views(self):
        for change in ('shirt', 'trousers', 'stripes', 'shape'):
            with self.subTest(change=change):
                self.camera = SessionMatcher()
                self.show(0, {1: self.features[0]})
                crop = self.crop.copy()
                if change == 'stripes':
                    crop[:80] = np.repeat([10, 200] * 4, 10)[:, None, None]
                elif change == 'shirt':
                    crop[:80] = 220
                elif change == 'trousers':
                    crop[80:] = 220
                self.assertEqual(self.show(500, {2: self.features[0]}, crop=crop,
                                           width=36 if change == 'shape' else 64), ['P2'])

    def test_tracker_expires_but_live_and_final_events_keep_one_person(self):
        state = VideoAnalysis(Config(sampleFps=5, cam04SlotAppearance=False), 320, 240)
        frame = np.full((240, 320, 3), 105, np.uint8)
        detections = [((10, 10, 74, 170), 'person', .9)]
        with patch('backend.pipeline.all_rack_pipeline.embedding', return_value=self.features[0].copy()):
            for t in (0, .2, .4, .6, 301, 301.2, 301.4, 301.6, 301.8):
                people = state.people(frame, detections, t)
                state.frames.append(dict(t=t, persons=people, rackDetected=30, rackCounted=30, slotsOccupied=30))
                if t == 0:
                    self.assertIsNone(people[0]['identity'])
                if t == .6:
                    first = people[0]['trackId']
                    self.assertEqual(people[0]['identity'], 'P1')
            last = people[0]['trackId']
            self.assertNotEqual(first, last)
            preview = preview_person_tracks(detections, state.people(frame, detections, 301.85, record=False))
            self.assertEqual(preview[0]['identity'], 'P1')
        state.motion.events = [
            dict(t=t, confirmedAt=t, kind=kind, trackId=tid, item=1, slot=None, crossing=False)
            for t, kind, tid in ((.6, 'TAKE', first), (301.8, 'RETURN', last))]
        with patch('backend.pipeline.all_rack_pipeline.align_slot_evidence', return_value=state.motion.events):
            live = state.live_result()
            result = state.result()
        self.assertEqual([e['identity'] for e in live['events']], ['P1', 'P1'])
        self.assertEqual([(e['trackId'], e['identity'], e['points']) for e in result['events']],
                         [(first, 'P1', 0), (last, 'P1', 1)])
        self.assertEqual(result['trackIdentity'], {first: 'P1', last: 'P1'})
        self.assertEqual([g['score'] for g in result['identities']], [1])
        self.assertEqual(result['frames'][0]['persons'][0]['identity'], 'P1')
        self.assertEqual(result['diagnostics']['tracking']['eventIdentityLinks'], 1)
        json.dumps(result, allow_nan=False)

    def test_dense_export_resolves_pending_prefix_and_preserves_pending_rival(self):
        report = dict(width=320, height=240, duration=1, events=[], trackIdentity={'19': 'P6'},
                      identities=[dict(identity='P6', trackIds=[6, 19])])
        frame = dict(t=0, previewPeople=[dict(trackId=i, identity=None, box=(5, 6, 50, 140)) for i in (19, 20)])
        with TemporaryDirectory() as path:
            output = Path(path) / 'marked.ass'
            mark_file(output, report, [frame], Config(), dict(showZones=False, showBoxes=True,
                                                             steadyBoxes=False), lambda: None)
            self.assertIn('P6 · T19', output.read_text())
            self.assertIn('Pending · T20', output.read_text())

    def test_final_event_link_reconciles_early_person_ids_without_moving_points(self):
        state = VideoAnalysis(Config(cam04SlotAppearance=False), 320, 240)
        first, second = (10, 20, 74, 180), (20, 20, 84, 180)
        state.tracks = {
            7: dict(trackId=7, firstT=1, lastT=75, frames=191, carryingFrames=0,
                    score=0, mirrorExcluded=0, identity='P5'),
            90: dict(trackId=90, firstT=230, lastT=483, frames=1115, carryingFrames=1,
                     score=1, mirrorExcluded=0, identity='P23'),
        }
        # Other people in the session took earlier P-numbers. The returner
        # received P23 before its later views resembled the pickup actor.
        for _ in range(23):
            state.matcher.session.allocate()
        state.matcher.labels.update({7: 'P5', 90: 'P23'})
        return_feature = .8134*self.features[0] + np.sqrt(1-.8134**2)*self.features[1]
        for tid, at, box, label, feature in ((7, 31.6, first, 'P5', self.features[0]),
                                              (90, 471.4, second, 'P23', return_feature)):
            for i in range(5):
                state.matcher.views.observe(tid, at + i*.3, box, .9, feature, self.crop,
                                            session=state.matcher.session, identity=label)
        state.frames = [dict(t=at, rackDetected=30, rackCounted=30, slotsOccupied=30,
                             persons=[dict(trackId=tid, box=box, identity=label)])
                        for at, tid, box, label in ((31.6, 7, first, 'P5'),
                                                    (471.4, 90, second, 'P23'))]
        events = [dict(kind=kind, takeId=1, t=at, trackId=tid, confirmed=True,
                       points=points, scored=bool(points))
                  for kind, at, tid, points in (('TAKE',31.6,7,0), ('RETURN',471.4,90,1))]
        with patch('backend.pipeline.all_rack_pipeline.align_slot_evidence', return_value=[]), \
             patch('backend.pipeline.all_rack_pipeline.score', return_value=events):
            report = state.result()
        self.assertEqual(report['trackIdentity'], {7: 'P5', 90: 'P5'})
        self.assertEqual(report['diagnostics']['tracking']['eventIdentityLinks'], 1)
        self.assertGreater(report['events'][1]['appearanceSimilarity'], .80)
        self.assertLess(report['events'][1]['appearanceSimilarity'], .83)
        self.assertEqual(report['events'][0]['points'], 0)
        self.assertEqual(report['events'][1]['points'], 1)
        self.assertEqual([track['score'] for track in report['tracks']], [0, 1])
        self.assertEqual([frame['persons'][0]['identity'] for frame in report['frames']], ['P5', 'P5'])
        self.assertEqual(state.matcher.session.canonical('P23'), 'P5')
        json.dumps(report, allow_nan=False)
        other_camera = SessionMatcher(state.matcher.session)
        for i in range(3):
            other_camera.observe(32, i*.3, second, .9, return_feature, self.crop)
            people = [dict(trackId=32, box=second)]
            other_camera.update(people, i*.3, {32})
        self.assertEqual(people[0]['identity'], 'P5')

    def test_event_link_cannot_join_people_seen_together(self):
        self.show(0, {7: self.features[0], 90: self.features[0]})
        labels = dict(self.camera.labels)
        self.assertEqual(self.camera.reconcile_event_links({(7,90): .99}), 0)
        self.assertEqual(self.camera.labels, labels)

    def test_event_link_splits_actor_from_conflicted_provisional_group(self):
        first = self.camera.session.allocate()
        second = self.camera.session.allocate()
        self.camera.labels.update({7: first, 8: first, 90: second, 91: second})
        self.camera.peers[91].add(8)
        actor_samples = []
        for _ in range(3):
            sample = (self.features[0], np.zeros((2, 3)), .9, .4, np.zeros(2))
            actor_samples.append(sample)
            self.session.add(second, sample, owner=(self.camera.owner, 90))
            self.session.add(second, (self.features[1], np.zeros((2, 3)), .9, .4,
                                      np.zeros(2)), owner=(self.camera.owner, 91))
        self.assertEqual(self.camera.reconcile_event_links({(7,90): .99}), 1)
        self.assertEqual(self.camera.labels[90], first)
        self.assertEqual(self.camera.labels[91], second)
        self.assertNotIn(second, self.session.aliases)
        self.assertTrue(all(any(item is sample for item in self.session.views[first])
                            for sample in actor_samples))
        self.assertTrue(all(not any(item is sample for item in self.session.views[second])
                            for sample in actor_samples))
