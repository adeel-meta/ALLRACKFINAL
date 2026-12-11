"""Live snapshots must not mutate the scores used by final analysis."""
from types import SimpleNamespace
from unittest import TestCase
from unittest.mock import patch

from backend.pipeline.all_rack_pipeline import Config, RackCrossingReview, VideoAnalysis


class LiveResultsTests(TestCase):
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
