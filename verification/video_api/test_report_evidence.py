"""A blocked or failed encoder must leave the report and other clips usable."""
import shutil
import subprocess
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Event
import time
from unittest import TestCase, skipUnless
from unittest.mock import patch

from fastapi import FastAPI
from fastapi.testclient import TestClient

from backend.pipeline.all_rack_pipeline import encode_evidence
from backend.video_pipeline_api import router


@skipUnless(shutil.which('ffmpeg') and shutil.which('ffprobe'), 'FFmpeg is required')
class ReportEvidenceTests(TestCase):
    def test_report_survives_an_encoder_failure_and_remaining_clip_downloads(self):
        self.assert_report_and_clip(all_frames=False)

    def test_full_frame_report_and_clip_download_remain_available(self):
        self.assert_report_and_clip(all_frames=True)

    def assert_report_and_clip(self, *, all_frames):
        blocked = Event()
        resume = Event()

        class Analysis:
            def __init__(self, config, width, height, recognition):
                self.config, self.width, self.height = config, width, height
                self.frames, self.boxes = [], []
                self.subsamples, self.skipped, self.person_probes = 1, 0, 0

            def predictions(self, frame):
                return None, [], []

            def people(self, frame, detections, t, record=True):
                return []

            def sample(self, frame, t, predictions=None):
                return {'t': t}

            def live_result(self):
                return {'events': [], 'log': []}

            def result(self, source, end, check_cancel):
                return {'frames': self.frames, 'events': [{'t': 1, 'kind': 'INCONCLUSIVE'},
                                                         {'t': 3, 'kind': 'INCONCLUSIVE'}]}

        def encode(source, windows, destination, check_cancel):
            if destination.name == 'event-0.mp4':
                blocked.set()
                if not resume.wait(timeout=10):
                    raise TimeoutError('Evidence test did not release the encoder')
                raise RuntimeError('Simulated encoder failure')
            encode_evidence(source, windows, destination, check_cancel)

        app = FastAPI()
        app.include_router(router)
        with TemporaryDirectory() as directory, TestClient(app) as client:
            video = Path(directory) / 'source.mp4'
            subprocess.run(['ffmpeg', '-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=160x120:rate=10',
                            '-t', '14', '-c:v', 'mpeg4', str(video)], check=True)
            created = client.post('/api/video-analysis/jobs', json={'sampleFps': 1, 'allFrames': all_frames})
            self.assertEqual(created.status_code, 201)
            job = '/api/video-analysis/jobs/' + created.json()['id']
            try:
                with patch('backend.pipeline.all_rack_pipeline.VideoAnalysis', Analysis), \
                     patch('backend.pipeline.all_rack_pipeline.encode_evidence', side_effect=encode):
                    self.assertEqual(client.put(job + '/source', content=video.read_bytes()).status_code, 202)
                    self.assertTrue(blocked.wait(timeout=10))
                    self.assertTrue(client.get(job).json()['reportReady'])
                    early = client.get(job + '/report').json()
                    self.assertEqual(len(early['frames']), 14)
                    self.assertEqual(len(early['events']), 2)
                    self.assertIn('windows', early['events'][0])
                    self.assertNotIn('clip', early['events'][0])
                    self.assertEqual(client.get(job + '/result').status_code, 409)
                    if all_frames:
                        self.assertEqual(early['analyzedFrames'], 140)
                        status = client.get(job, params={'after': 138}).json()
                        self.assertTrue(status['progress']['framesComplete'])
                        self.assertEqual([row['done'] for row in status['previewFrames']], [139, 140])

                    with self.assertLogs(level='ERROR'):
                        resume.set()
                        deadline = time.monotonic() + 10
                        while time.monotonic() < deadline:
                            status = client.get(job).json()
                            if status['status'] != 'running':
                                break
                            time.sleep(.05)
                    self.assertEqual(status['status'], 'done')
                    self.assertEqual(status['evidence']['clips'], [None, 'event-1.mp4'])
                    self.assertEqual(status['evidence']['errors'], [0])
                    clip = client.get(job + '/clips/event-1.mp4')
                    self.assertEqual(clip.status_code, 200)
                    self.assertEqual(clip.content[4:8], b'ftyp')
            finally:
                resume.set()
                client.delete(job)
