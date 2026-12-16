"""Full-frame inference preserves source timestamps and the existing rule clock."""
from collections import OrderedDict
from hashlib import blake2s
import json
import math
from pathlib import Path
import shutil
import subprocess
from tempfile import TemporaryDirectory
from types import SimpleNamespace
from unittest import TestCase, skipUnless
from unittest.mock import patch

import numpy as np

from backend.pipeline.all_rack_pipeline import (Config, VideoAnalysis, analyze_native_frames,
    prepare, preview_person_tracks, process_video, suppress_partial_people)


class RecordingAnalysis(VideoAnalysis):
    def __init__(self, config, width, height, recognition):
        self.config, self.width, self.height = config, width, height
        self.frames, self.rule_ticks, self.detected = [], [], []
        self.subsamples = 2
        self.skipped = self.person_probes = 0

    def predictions(self, rgb, *, include_equipment=True):
        self.detected.append(blake2s(rgb).hexdigest())
        return None, [], []

    def sample(self, rgb, t, predictions=None):
        self.rule_ticks.append((t, blake2s(rgb).hexdigest()))
        return {'t': t}

    def intermediate(self, rgb, t, predictions=None):
        self.sample(rgb, t, predictions)
        return []

    def people(self, frame, detections, t, record=True):
        return []

    def result(self, source, end, check_cancel):
        return dict(frames=self.frames, events=[], ticks=self.rule_ticks, detected=self.detected)


@skipUnless(shutil.which('ffmpeg') and shutil.which('ffprobe'), 'FFmpeg is required')
class NativeFrameTests(TestCase):
    def test_worker_cache_only_reuses_exact_equipment_inputs_and_settings(self):
        model = SimpleNamespace(equipment_cache=OrderedDict())
        rgb = np.zeros((240, 320, 3), np.uint8)
        with (patch('backend.pipeline.all_rack_pipeline.session', return_value=model),
              patch('backend.pipeline.all_rack_pipeline.detect', return_value=[]) as detector):
            for threshold, hits in ((.25, 0), (.25, 1), (.45, 0)):
                state = VideoAnalysis(Config(sampleFps=5, confidence=threshold), 320, 240)
                state.equipment_detections(rgb, prepare(rgb))
                self.assertEqual(state.tracking_stats['equipmentCacheHits'], hits)
            rgb[100, 150] = 255
            state = VideoAnalysis(Config(sampleFps=5, confidence=.25), 320, 240)
            state.equipment_detections(rgb, prepare(rgb))
            self.assertEqual(detector.call_count, 3)

    def test_exact_input_cache_keeps_models_separate_and_rechecks_changed_pixels(self):
        state = VideoAnalysis(Config(sampleFps=5, cam04SlotAppearance=False), 320, 240)
        rgb = np.zeros((240, 320, 3), np.uint8)
        with (patch('backend.pipeline.all_rack_pipeline.session', side_effect=lambda i: i),
              patch('backend.pipeline.all_rack_pipeline.detect', return_value=[]) as detector):
            for t in (0, .2):
                state.frames.append(state.sample(rgb, t))
            self.assertEqual(detector.call_count, 2)
            self.assertEqual(state.tracking_stats['personUpdates'], 2)
            self.assertEqual(state.tracking_stats['identicalInputHits'], 2)
            rgb[100, 150] = 255
            state.sample(rgb, .4)
            self.assertEqual(detector.call_count, 4)
            self.assertEqual(state.tracking_stats['equipmentPasses'], 2)
            self.assertEqual(state.skipped, 0)

    def test_static_overlap_and_one_frame_noise_do_not_permanently_raise_rate(self):
        state = VideoAnalysis(Config(sampleFps=5, adaptiveTracking=True), 320, 240)
        subjects = [dict(trackId=i, box=(10+i, 10, 55+i, 130)) for i in (1, 2)]
        for i in range(16):
            people = subjects + ([dict(trackId=3, box=(150, 30, 200, 160))] if i == 13 else [])
            state.update_tracking_rate(people, i / 5)
        self.assertEqual(state.tracking_rate(3), 5)
        state.update_tracking_rate(subjects[:1], 3.2)
        self.assertEqual(state.tracking_rate(3.2), 20)

    def test_adaptive_tracking_preserves_rule_samples_across_rate_changes(self):
        state = VideoAnalysis(Config(sampleFps=5, adaptiveTracking=True, cam04SlotAppearance=False), 320, 240)
        video = [(n / 20, .05, np.zeros((240, 320, 3), np.uint8)) for n in range(60)]
        state.approach_until = 1.99
        state.interaction_until = .99
        with (patch('backend.pipeline.all_rack_pipeline.native_frames', return_value=iter(video)),
              patch.object(state, 'equipment_detections', return_value=[]) as equipment,
              patch.object(state, 'primary_people', return_value=[]) as people):
            rows = list(analyze_native_frames(None, state, 3, 15, 20, lambda: None))
        self.assertEqual(state.adaptive_counts, {20: 20, 10: 10, 5: 6})  # Includes the final picture.
        self.assertEqual((people.call_count, equipment.call_count), (36, 15))
        self.assertEqual([frame['t'] for frame in state.frames], [i / 5 for i in range(15)])
        self.assertTrue(rows[-1][2])

    def test_adaptive_overlap_and_loss_hold_then_decay(self):
        state = VideoAnalysis(Config(sampleFps=5, adaptiveTracking=True), 320, 240)
        one = dict(trackId=1, box=(10, 20, 50, 90))
        two = dict(trackId=2, box=(15, 20, 55, 90))
        state.update_tracking_rate([one, two], 1)
        self.assertEqual(state.tracking_rate(1.1), 20)
        state.update_tracking_rate([one], 2)
        self.assertEqual(state.tracking_rate(3.9), 20)
        self.assertEqual(state.tracking_rate(4.1), 5)
        for opts in [dict(sampleFps=1), dict(allFrames=True), dict(detectorFps=20),
                     dict(skipUnchanged=True), dict(equipmentOnly=True)]:
            with self.assertRaises(ValueError):
                Config(adaptiveTracking=True, **{'sampleFps': 5, **opts})

    def test_review_flags_torso_id_taking_over_an_existing_body(self):
        state = VideoAnalysis(Config(cam04SlotAppearance=False), 320, 240)
        body, torso = (20, 20, 100, 220), (42, 20, 99, 119)
        state.record_handoffs([dict(trackId=3, box=torso), dict(trackId=7, box=body)], 1)
        state.record_handoffs([dict(trackId=3, box=body)], 1.2)
        self.assertEqual(state.handoff_examples, [dict(t=1.2, previousId=7, nextId=3)])

    def test_handoff_review_requires_an_isolated_short_gap_and_is_bounded(self):
        state = VideoAnalysis(Config(cam04SlotAppearance=False), 320, 240)
        def at(t, *ids):
            state.record_handoffs([dict(trackId=tid, box=(10, 20, 80, 130)) for tid in ids], t)
        at(0, 1)
        at(.05)
        at(.1, 2)
        at(.2, 2, 3)
        at(.3, 4)
        at(1, 5)
        self.assertEqual(state.handoff_examples, [dict(t=.1, previousId=1, nextId=2)])
        for i in range(25):
            at(1.1 + i * .1, 6 + i)
        self.assertEqual(len(state.handoff_examples), 20)
        self.assertEqual(state.tracking_stats['possibleHandoffs'], 26)

    def test_dense_person_preview_uses_current_tracker_assignment(self):
        tracked = [dict(box=(11, 10, 31, 40), trackId=7)]
        boxes = preview_person_tracks([((11, 10, 31, 40), 'person', .3),
                                       ((60, 10, 80, 40), 'person', .8)], tracked)
        self.assertEqual(boxes[0]['trackId'], 7)
        self.assertEqual(boxes[0]['box'], (11, 10, 31, 40))
        self.assertTrue(boxes[0]['weak'])
        self.assertNotIn('trackId', boxes[1])

    def test_visible_person_keeps_id_through_dense_frames_between_event_samples(self):
        video = [(n / 20, .05, np.full((240, 320, 3), n, np.uint8)) for n in range(9)]
        state = VideoAnalysis(Config(sampleFps=5, detectorFps=20, cam04SlotAppearance=False), 320, 240)
        # A visible person moves far enough between two event ticks that IoU
        # alone cannot link the first and second boxes, and turns while moving.
        def predictions(frame, *, include_equipment=True):
            x = 10 + int(frame[0, 0, 0]) * 20
            return None, [], [((x, 10, x + 40, 130), 'person', .9)]

        def embedding(frame, _box):
            angle = min(int(frame[0, 0, 0]), 4) * .27
            return np.array([math.cos(angle), math.sin(angle)])

        with (patch('backend.pipeline.all_rack_pipeline.native_frames', return_value=iter(video)),
              patch.object(state, 'predictions', side_effect=predictions),
              patch('backend.pipeline.all_rack_pipeline.embedding', side_effect=embedding)):
            rows = list(analyze_native_frames(None, state, .45, 3, 20, lambda: None))

        self.assertEqual([frame['t'] for frame in state.frames], [0, .2, .4])
        track_id = state.frames[0]['persons'][0]['trackId']
        self.assertEqual(len(state.tracks), 1)
        self.assertEqual(state.tracks[track_id]['frames'], 3)
        self.assertEqual(state.tracker.frame_id, len(video))
        self.assertEqual([(row.get('previewPeople') or row['persons'])[0]['trackId'] for _, row, _ in rows],
                         [track_id] * len(video))

    def test_partial_body_does_not_create_a_second_id_during_a_reach(self):
        body = ((20, 20, 100, 220), 'person', .28)
        partial = ((42, 20, 99, 119), 'person', .78)
        previous = (18, 19, 98, 221)
        self.assertEqual(suppress_partial_people([partial, body], [previous]), [body])
        self.assertEqual(suppress_partial_people([partial, body], [previous, partial[0]]), [partial, body])

    def test_dense_preview_reuses_only_display_boxes_between_rule_ticks(self):
        state = VideoAnalysis(Config(sampleFps=5, detectorFps=20, cam04SlotAppearance=False), 320, 240)
        video = [(n / 20, .05, np.zeros((240, 320, 3), np.uint8)) for n in range(9)]
        weight = ((10, 20, 25, 35), 'dumbbell', .8)
        with (patch('backend.pipeline.all_rack_pipeline.native_frames', return_value=iter(video)),
              patch.object(state, 'equipment_detections', return_value=[weight]) as equipment,
              patch.object(state, 'primary_people', return_value=[]) as people):
            rows = [row for _, row, _ in analyze_native_frames(None, state, .45, 3, 20, lambda: None)]
        self.assertEqual((equipment.call_count, people.call_count), (3, 9))
        self.assertEqual([row['t'] for row in state.frames], [0, .2, .4])
        self.assertEqual(rows[1]['displayEquipment'], rows[0]['displayEquipment'])
        self.assertEqual(rows[1]['displayEquipment'][0]['observedAt'], 0)
        self.assertEqual(rows[1]['equipment'], [])
        self.assertTrue(all(row['equipment'] for row in state.frames))

    def test_variable_rate_video_runs_inference_for_each_native_picture(self):
        with TemporaryDirectory() as directory:
            source = Path(directory) / 'variable.mp4'
            subprocess.run(['ffmpeg', '-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=96x64:rate=12',
                            '-t', '3', '-vf', 'select=not(eq(mod(n\\,3)\\,1))', '-fps_mode', 'vfr',
                            '-c:v', 'mpeg4', str(source)], check=True)
            timestamps = json.loads(subprocess.check_output(['ffprobe', '-v', 'error', '-select_streams', 'v:0',
                '-show_entries', 'frame=best_effort_timestamp_time', '-of', 'json', str(source)]))['frames']
            progress = []
            with patch('backend.pipeline.all_rack_pipeline.VideoAnalysis', RecordingAnalysis):
                sampled = process_video(source, Config(sampleFps=2, evidence=False))
                full = process_video(source, Config(sampleFps=2, allFrames=True, evidence=False),
                    progress=lambda frame, done, total, skipped, elapsed, **extra: progress.append(
                        (frame['t'], done, total, extra['estimated_total'])))

        self.assertGreater(len(timestamps), len(sampled['frames']))
        self.assertEqual(full['analyzedFrames'], len(timestamps))
        self.assertEqual(len(full['detected']), len(timestamps))
        self.assertEqual(full['ticks'], sampled['ticks'])
        self.assertEqual(full['frames'], sampled['frames'])
        for index, (entry, timestamp) in enumerate(zip(progress, timestamps, strict=True), 1):
            self.assertAlmostEqual(entry[0], float(timestamp['best_effort_timestamp_time']), places=5)
            self.assertEqual(entry[1], index)
        self.assertEqual(progress[-1][1:], (len(timestamps), len(timestamps), False))

    def test_detection_rate_selects_source_frames_without_changing_rule_samples(self):
        with TemporaryDirectory() as directory, patch(
                'backend.pipeline.all_rack_pipeline.VideoAnalysis', RecordingAnalysis):
            for source_fps in (60, 12):
                source = Path(directory) / f'source-{source_fps}.mp4'
                subprocess.run(['ffmpeg', '-v', 'error', '-f', 'lavfi', '-i', f'testsrc2=size=96x64:rate={source_fps}',
                                '-t', '2', '-c:v', 'mpeg4', str(source)], check=True)
                baseline = process_video(source, Config(sampleFps=5, allFrames=True, evidence=False))
                for target in (20, 30):
                    with self.subTest(source_fps=source_fps, target=target):
                        progress = []
                        result = process_video(source, Config(sampleFps=5, detectorFps=target, evidence=False),
                            progress=lambda frame, done, total, skipped, elapsed, **extra: progress.append(
                                (frame['t'], done, total, extra['estimated_total'])))
                        self.assertEqual(result['ticks'], baseline['ticks'])
                        self.assertEqual(result['frames'], baseline['frames'])
                        self.assertEqual(result['detectorFps'], target)
                        # Retain the final source frame to mark progress complete.
                        expected = 2 * target + 1 if source_fps > target else 2 * source_fps
                        self.assertEqual(result['analyzedFrames'], expected)
                        self.assertEqual(len(set(row[0] for row in progress)), expected)
                        self.assertEqual(progress[-1][1:], (expected, expected, False))
