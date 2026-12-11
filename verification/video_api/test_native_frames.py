"""Full-frame inference preserves source timestamps and the existing rule clock."""
from hashlib import blake2s
import json
from pathlib import Path
import shutil
import subprocess
from tempfile import TemporaryDirectory
from unittest import TestCase, skipUnless
from unittest.mock import patch

from backend.pipeline.all_rack_pipeline import Config, VideoAnalysis, preview_person_tracks, process_video


@skipUnless(shutil.which('ffmpeg') and shutil.which('ffprobe'), 'FFmpeg is required')
class NativeFrameTests(TestCase):
    def test_dense_person_preview_keeps_rule_track_label(self):
        previous = [dict(box=(10, 10, 30, 40), trackId=7)]
        boxes = preview_person_tracks([((11, 10, 31, 40), 'person', .9),
                                       ((60, 10, 80, 40), 'person', .8)], previous)
        self.assertEqual(boxes[0]['trackId'], 7)
        self.assertNotIn('trackId', boxes[1])
        self.assertEqual(previous, [dict(box=(10, 10, 30, 40), trackId=7)])

    def test_variable_rate_video_runs_inference_for_each_native_picture(self):
        class Analysis(VideoAnalysis):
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

            intermediate = sample

            def result(self, source, end, check_cancel):
                return dict(frames=self.frames, events=[], ticks=self.rule_ticks, detected=self.detected)

        with TemporaryDirectory() as directory:
            source = Path(directory) / 'variable.mp4'
            subprocess.run(['ffmpeg', '-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=96x64:rate=12',
                            '-t', '3', '-vf', 'select=not(eq(mod(n\\,3)\\,1))', '-fps_mode', 'vfr',
                            '-c:v', 'mpeg4', str(source)], check=True)
            timestamps = json.loads(subprocess.check_output(['ffprobe', '-v', 'error', '-select_streams', 'v:0',
                '-show_entries', 'frame=best_effort_timestamp_time', '-of', 'json', str(source)]))['frames']
            progress = []
            with patch('backend.pipeline.all_rack_pipeline.VideoAnalysis', Analysis):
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
