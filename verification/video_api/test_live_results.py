"""Live snapshots must not mutate the scores used by final analysis."""
from types import SimpleNamespace
from unittest import TestCase
from unittest.mock import patch

from backend.pipeline.all_rack_pipeline import Config, RackCrossingReview, SlotHistory, VideoAnalysis
from backend.pipeline.slot_appearance import observe_slot_changes, visible_segments


class LiveResultsTests(TestCase):
    def test_incremental_evidence_matches_batch_through_occlusions_and_reset(self):
        analysis = VideoAnalysis(Config(sampleFps=5), 320, 240)
        position = {'id': 'rack'}
        readings = analysis.appearance_reads['rack'] = []
        states = (['unknown'] * 3 + ['occupied'] * 10 + ['empty'] * 30 +
                  ['unknown'] * 3 + ['empty'] * 35 + ['occupied'] * 55 +
                  ['unknown'] * 25 + ['empty'] * 55 + ['occupied'] * 60)
        for i, state in enumerate(states):
            readings.append((i / 5, state))
            expected = [observe_slot_changes(segment, SlotHistory(), .2)
                        for segment in visible_segments(readings)]
            self.assertEqual(list(analysis.position_changes(position)), expected)
        self.assertEqual([[c.kind for c in group] for group in expected], [['TAKE', 'RETURN'], ['RETURN']])
        with patch.object(SlotHistory, 'update', side_effect=AssertionError('replayed prior evidence')):
            self.assertEqual(list(analysis.position_changes(position)), expected)

    def test_crossing_checks_only_time_windows_and_includes_endpoints(self):
        review = RackCrossingReview([], 1)
        point = (50, 50)
        rows = review.observations[review.cell(point)]
        rows.extend([(1, point), (8, point), (13.01, point)])
        self.assertFalse(review.fixed_across(point, 10, 11))
        rows.insert(2, (13, point))
        self.assertTrue(review.fixed_across(point, 10, 11))

    def test_provisional_scoring_does_not_change_final_tracks(self):
        analysis = VideoAnalysis.__new__(VideoAnalysis)
        analysis.config = SimpleNamespace(equipmentOnly=False, graceSeconds=300)
        analysis.frames = [{'t': 1, 'slotsOccupied': 32}]
        analysis.motion = SimpleNamespace(events=[{'kind': 'TAKE'}])
        analysis.flips, analysis.boxes = [], []
        analysis.tracks = {1: {'score': 0}}
        analysis.appearance = None
        analysis.crossing_review = RackCrossingReview([], 1, 0)

        def scoring(transitions, frames, tracks, grace):
            tracks[1]['score'] += 1
            return [{'t': 1, 'kind': 'TAKE'}]

        with patch('backend.pipeline.all_rack_pipeline.align_slot_evidence', return_value=[]), \
             patch('backend.pipeline.all_rack_pipeline.score', side_effect=scoring):
            snapshot = analysis.live_result()

        self.assertEqual(analysis.tracks[1]['score'], 0)
        self.assertEqual(snapshot['events'][0]['kind'], 'TAKE')
        self.assertIn('provisional', snapshot['log'][1])

    def test_held_appearance_change_is_published_before_wrist_review(self):
        analysis = VideoAnalysis(Config(), 2560, 1440)
        position = {'id': 'test-position', 'box': (10, 10, 20, 20)}
        analysis.appearance = {'positions': [position]}
        analysis.appearance_view = SimpleNamespace(box=lambda box: box)
        analysis.appearance_step = 1
        analysis.frames = [dict(t=t, slotsOccupied=32) for t in range(25)]
        readings = [(t, 'occupied' if t < 3 else 'empty') for t in range(25)]
        analysis.appearance_reads = {'test-position': readings[:7]}
        self.assertEqual(analysis.live_result()['events'], [])

        analysis.appearance_reads['test-position'] = readings
        events = analysis.live_result()['events']
        self.assertEqual([(event['kind'], event['suggestedKind'], event['t'], event['points'])
                          for event in events], [('INCONCLUSIVE', 'TAKE', 3, 0)])
        self.assertEqual(analysis.crossing_review.appearance_cues, [])
