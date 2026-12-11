"""Exercise partial uploads with real MP4 and WebM decoders."""
import asyncio
from pathlib import Path
import shutil
import subprocess
from tempfile import TemporaryDirectory
import threading
import time
from types import SimpleNamespace
from urllib.request import Request as HttpRequest, urlopen
from unittest import TestCase, skipUnless
from unittest.mock import patch

from fastapi import FastAPI
from fastapi import HTTPException
from fastapi.testclient import TestClient

from backend.video_pipeline_api import Job, jobs, router, stream_source
from backend.pipeline.all_rack_pipeline import Config, process_video
from backend.streaming_source import serve_source


@skipUnless(shutil.which('ffmpeg') and shutil.which('ffprobe'), 'FFmpeg is required')
class StreamingUploadTests(TestCase):
    def test_deferred_upload_accepts_concurrent_ranges_and_starts_once(self):
        class Request:
            def __init__(self, start, payload, total, gate=None):
                self.headers = {'content-range': f'bytes {start}-{start + len(payload) - 1}/{total}'}
                self.payload, self.gate = payload, gate

            async def stream(self):
                if self.gate is not None:
                    yield self.payload[:1]
                    await self.gate.wait()
                    yield self.payload[1:]
                else:
                    yield self.payload

        async def upload(key, job):
            started = []
            with patch('backend.video_pipeline_api.executor.submit', side_effect=lambda *args: started.append(args)):
                await stream_source(key, Request(0, b'abcd', 12))
                self.assertEqual(job.status, 'uploading')
                gate = asyncio.Event()
                left = asyncio.create_task(stream_source(key, Request(4, b'efgh', 12, gate)))
                right = asyncio.create_task(stream_source(key, Request(8, b'ijkl', 12, gate)))
                await asyncio.sleep(0)
                self.assertEqual(job.active_writes, 2)
                self.assertEqual(job.status, 'uploading')
                self.assertEqual(len(started), 0)
                with self.assertRaises(HTTPException) as overlap:
                    await stream_source(key, Request(6, b'gh', 12))
                self.assertEqual(overlap.exception.status_code, 409)
                gate.set()
                await asyncio.gather(left, right)
                self.assertEqual(job.received_bytes, 12)
                self.assertEqual((job.directory / 'source').read_bytes(), b'abcdefghijkl')
                self.assertEqual(job.status, 'running')
                self.assertEqual(len(started), 1)
                self.assertEqual(job.active_writes, 0)

        with TemporaryDirectory() as directory:
            key = 'deferred-upload-test'
            job = Job(Path(directory), SimpleNamespace(equipmentOnly=True), upload_first=True)
            jobs[key] = job
            try:
                asyncio.run(upload(key, job))
            finally:
                jobs.pop(key, None)

    def test_ordered_upload_starts_analysis_after_final_chunk(self):
        class Analysis:
            def __init__(self, config, width, height, recognition):
                self.frames, self.boxes = [], []
                self.subsamples = 1
                self.skipped = self.person_probes = 0

            def sample(self, frame, t):
                return {'t': t}

            def live_result(self):
                return {'events': [], 'log': []}

            def result(self, source, end, check_cancel):
                return {'frames': self.frames, 'events': []}

        app = FastAPI()
        app.include_router(router)
        with TemporaryDirectory() as directory, TestClient(app) as client:
            video = Path(directory) / 'source.mp4'
            subprocess.run(['ffmpeg', '-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=96x64:rate=10',
                            '-t', '2', '-c:v', 'mpeg4', str(video)], check=True)
            data = video.read_bytes()
            created = client.post('/api/video-analysis/jobs', json={'sampleFps': 1, 'equipmentOnly': True,
                'evidence': False, 'uploadFirst': True})
            self.assertEqual(created.status_code, 201)
            self.assertTrue(created.json()['deferredInference'])
            job_id = created.json()['id']
            job = '/api/video-analysis/jobs/' + job_id
            middle = len(data) // 2
            try:
                with patch('backend.pipeline.all_rack_pipeline.VideoAnalysis', Analysis):
                    first = client.put(job + '/source', content=data[:middle],
                        headers={'Content-Range': f'bytes 0-{middle - 1}/{len(data)}'})
                    self.assertEqual(first.status_code, 202)
                    status = client.get(job).json()
                    self.assertEqual(status['status'], 'uploading')
                    self.assertEqual(status['progress'], {})
                    second = client.put(job + '/source', content=data[middle:],
                        headers={'Content-Range': f'bytes {middle}-{len(data) - 1}/{len(data)}'})
                    self.assertEqual(second.status_code, 202)
                    deadline = time.monotonic() + 10
                    while time.monotonic() < deadline:
                        status = client.get(job).json()
                        if status['status'] in ('done', 'failed'):
                            break
                        time.sleep(.05)
                    self.assertEqual(status['status'], 'done', status.get('error'))
                    self.assertEqual(len(client.get(job + '/result').json()['frames']), 2)
            finally:
                client.delete(job)

    def test_reader_waits_for_missing_bytes_instead_of_reading_sparse_holes(self):
        with TemporaryDirectory() as directory:
            path = Path(directory) / 'source'
            with path.open('wb') as file:
                file.write(b'abc')
                file.seek(5)
                file.write(b'f')
            job = Job(Path(directory), object(), total_bytes=6, received_bytes=4,
                      received_ranges=[(0, 3), (5, 6)])
            received = []
            with serve_source(job) as url:
                def read():
                    with urlopen(HttpRequest(url, headers={'Range': 'bytes=0-5'}), timeout=5) as response:
                        received.append(response.read())
                thread = threading.Thread(target=read)
                thread.start()
                time.sleep(.1)
                self.assertTrue(thread.is_alive(), 'Reader must wait for the missing range')
                with path.open('r+b', buffering=0) as file:
                    file.seek(3)
                    file.write(b'de')
                with job.range_changed:
                    job.received_ranges = [(0, 6)]
                    job.range_changed.notify_all()
                thread.join(timeout=5)
                self.assertFalse(thread.is_alive())
                self.assertEqual(received, [b'abcdef'])

    def test_mp4_decodes_before_middle_range_is_uploaded(self):
        self.assert_partial_decode('mp4', '30', ['-c:v', 'mpeg4', '-q:v', '3'], 256 * 1024, 256 * 1024)

    def test_webm_decodes_without_waiting_for_the_cues(self):
        # A short tail leaves part of the WebM cues unavailable when FFmpeg opens the file.
        self.assert_partial_decode('webm', '12', ['-c:v', 'libvpx', '-deadline', 'realtime', '-b:v', '500k'],
                                   64 * 1024, 128)

    def assert_partial_decode(self, extension, duration, encoding, head_bytes, tail_bytes):
        class Request:
            def __init__(self, data, start, end, total):
                self.data = data
                self.headers = {'content-range': f'bytes {start}-{end - 1}/{total}'}

            async def stream(self):
                yield self.data

        with TemporaryDirectory() as directory:
            root = Path(directory)
            source = root / f'original.{extension}'
            subprocess.run(['ffmpeg', '-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=320x240:rate=10',
                            '-t', duration, *encoding, str(source)], check=True)
            data = source.read_bytes()
            tail_start = len(data) - tail_bytes
            self.assertGreater(tail_start, head_bytes)
            work = root / 'job'
            work.mkdir()
            job = Job(work, Config(equipmentOnly=True, sampleFps=1, evidence=False))
            key = 'stream-integration-test'
            jobs[key] = job
            decoded = threading.Event()
            failure = []

            class FakeAnalysis:
                def __init__(self, config, width, height, recognition):
                    self.frames, self.boxes = [], []
                    self.subsamples, self.skipped, self.person_probes = 1, 0, 0

                def sample(self, frame, t):
                    decoded.set()
                    return {'t': t}

                def live_result(self):
                    return {'events': [], 'log': []}

                def result(self, source, end, check_cancel):
                    self_path = Path(source)
                    if self_path.read_bytes() != data:
                        raise AssertionError('Final source did not match uploaded video')
                    return {'frames': self.frames, 'events': []}

            def real_pipeline(path, config, **kwargs):
                try:
                    return process_video(path, config, **kwargs)
                except Exception as error:
                    failure.append(error)
                    raise

            def send(start, end):
                return asyncio.run(stream_source(key, Request(data[start:end], start, end, len(data))))

            try:
                with patch('backend.pipeline.all_rack_pipeline.VideoAnalysis', FakeAnalysis), \
                     patch('backend.pipeline.all_rack_pipeline.process_video', side_effect=real_pipeline):
                    send(0, head_bytes)
                    send(tail_start, len(data))
                    self.assertTrue(decoded.wait(15), f'No frame decoded before upload completed: {failure}')
                    self.assertLess(job.received_bytes, len(data))
                    send(head_bytes, tail_start)
                    deadline = time.monotonic() + 10
                    while job.status not in ('done', 'failed') and time.monotonic() < deadline:
                        time.sleep(.05)
                    self.assertEqual(job.status, 'done', failure)
            finally:
                job.cancelled.set()
                with job.range_changed:
                    job.range_changed.notify_all()
                jobs.pop(key, None)
