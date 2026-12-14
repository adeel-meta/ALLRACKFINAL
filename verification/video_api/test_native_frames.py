"""Full-frame inference preserves source timestamps and the existing rule clock."""
from hashlib import blake2s
import json
import math
from pathlib import Path
import shutil
import subprocess
from tempfile import TemporaryDirectory
from unittest import TestCase, skipUnless
from unittest.mock import patch

import numpy as np

from backend.pipeline.all_rack_pipeline import Config, VideoAnalysis, analyze_native_frames, preview_person_tracks, process_video


class RecordingAnalysis(VideoAnalysis):
    def __init__(self, config, width, height, recognition):
        self.config, self.width, self.height = config, width, height
        self.frames, self.rule_ticks, self.detected = [], [], []
        self.subsamples = 2
        self.skipped = self.person_probes = 0

    def predictions(self, rgb):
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
    def test_dense_person_preview_uses_current_tracker_assignment(self):
        tracked = [dict(box=(11, 10, 31, 40), trackId=7)]
        boxes = preview_person_tracks([((11, 10, 31, 40), 'person', .3),
                                       ((60, 10, 80, 40), 'person', .8)], tracked)
        self.assertEqual(boxes[0]['trackId'], 7)
        self.assertNotIn('trackId', boxes[1])

    def test_visible_person_keeps_id_through_dense_frames_between_event_samples(self):
        video = [(n / 20, .05, np.full((240, 320, 3), n, np.uint8)) for n in range(9)]
        state = VideoAnalysis(Config(sampleFps=5, detectorFps=20, cam04SlotAppearance=False), 320, 240)
        # A visible person moves far enough between two event ticks that IoU
        # alone cannot link the first and second boxes, and turns while moving.
        def predictions(frame):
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
