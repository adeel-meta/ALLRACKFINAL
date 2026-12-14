import asyncio
from pathlib import Path
from tempfile import TemporaryDirectory
import time
from unittest import TestCase
from unittest.mock import patch

from fastapi import FastAPI, HTTPException
from fastapi.testclient import TestClient
from starlette.requests import ClientDisconnect

from backend import job_store
from backend.pipeline.all_rack_pipeline import Config
from backend import video_pipeline_api as api


class DurableJobsTests(TestCase):
    def setUp(self):
        self.temp = TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.saved = dict(api.jobs)
        api.jobs.clear()
        self.addCleanup(lambda: (api.jobs.clear(), api.jobs.update(self.saved)))
        patcher = patch('backend.job_store.directory', return_value=self.root)
        patcher.start()
        self.addCleanup(patcher.stop)
        app = FastAPI()
        app.include_router(api.router)
        self.client = TestClient(app)

    def job(self, status='created'):
        key = 'a' * 32
        directory = self.root/key
        directory.mkdir()
        job = api.Job(directory, Config(), status=status, durable=True, upload_first=True)
        api.jobs[key] = job
        return key, job

    def test_completed_summary_survives_restart_without_reading_full_result(self):
        key, job = self.job('done')
        job_store.atomic_json(job.directory/'result-summary.json', {'frames': [], 'sampleCount': 2765})
        (job.directory/'result.json').write_text('intentionally not valid JSON: must not be loaded')
        job_store.save(job)
        api.jobs.clear()
        api.restore_jobs()
        response = self.client.get(f'/api/video-analysis/jobs/{key}/result?view=summary')
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()['sampleCount'], 2765)

    def test_interrupted_worker_keeps_source_and_retries_same_job(self):
        key, job = self.job('running')
        (job.directory/'source').write_bytes(b'video')
        job.received_bytes = job.total_bytes = 5
        job_store.save(job)
        api.jobs.clear()
        api.restore_jobs()
        restored = api.jobs[key]
        self.assertEqual((restored.status, restored.stage, restored.recoverable), ('failed', 'interrupted', True))
        with patch.object(api.executor, 'submit') as submit:
            response = self.client.post(f'/api/video-analysis/jobs/{key}/retry')
            self.assertEqual(response.status_code, 202)
            submit.assert_called_once_with(api.run, restored)
        self.assertEqual((restored.directory/'source').read_bytes(), b'video')

    def test_recent_upload_activity_survives_cleanup_after_two_minutes(self):
        key, job = self.job('uploading')
        job.created = time.monotonic() - 200
        job.upload_activity = time.monotonic()
        api.remove_expired_jobs()
        self.assertIs(api.jobs[key], job)

    def test_range_retry_is_idempotent_and_changed_bytes_are_rejected(self):
        key, job = self.job()
        path = f'/api/video-analysis/jobs/{key}/stream-source'
        headers = {'Content-Range': 'bytes 0-3/8'}
        self.assertEqual(self.client.put(path, headers=headers, content=b'abcd').status_code, 202)
        self.assertEqual(self.client.put(path, headers=headers, content=b'abcd').status_code, 202)
        self.assertEqual(self.client.put(path, headers=headers, content=b'abce').status_code, 409)
        self.assertEqual(job.received_bytes, 4)
        self.assertEqual(job.status, 'uploading')

    def test_interrupted_range_preserves_prior_chunks_for_retry(self):
        key, job = self.job()
        path = f'/api/video-analysis/jobs/{key}/stream-source'
        self.client.put(path, headers={'Content-Range': 'bytes 0-3/8'}, content=b'abcd')

        class InterruptedRequest:
            headers = {'content-range': 'bytes 4-7/8'}

            async def stream(self):
                yield b'e'
                raise ClientDisconnect()

        with self.assertRaises(HTTPException):
            asyncio.run(api.stream_source(key, InterruptedRequest()))
        self.assertEqual(job.status, 'uploading')
        self.assertEqual(job.received_ranges, [(0, 4)])
        with patch.object(api.executor, 'submit') as submit:
            response = self.client.put(path, headers={'Content-Range': 'bytes 4-7/8'}, content=b'efgh')
            self.assertEqual(response.status_code, 202)
            submit.assert_called_once()
        self.assertEqual((job.directory/'source').read_bytes(), b'abcdefgh')

    def test_missing_model_is_not_ready(self):
        with patch('backend.pipeline.all_rack_pipeline.MODEL_PATHS', ('missing.onnx',)):
            response = self.client.get('/api/video-analysis/health')
        self.assertEqual(response.status_code, 503)
        self.assertFalse(response.json()['ok'])

    def test_job_does_not_encode_unused_preview_jpegs(self):
        key, job = self.job('running')
        def process(*args, **kwargs):
            self.assertIsNone(kwargs['preview'])
            return {'frames': [], 'events': [], 'elapsedSeconds': 0}
        with patch('backend.pipeline.all_rack_pipeline.process_video', side_effect=process):
            api.run(job)
        self.assertEqual(job.status, 'done')

    def test_event_clip_supports_byte_ranges_for_browser_seek(self):
        key, job = self.job('done')
        (job.directory/'clips').mkdir()
        (job.directory/'clips/event-0.mp4').write_bytes(bytes(range(100)))
        response = self.client.get(f'/api/video-analysis/jobs/{key}/clips/event-0.mp4', headers={'Range': 'bytes=10-19'})
        self.assertEqual(response.status_code, 206)
        self.assertEqual(response.content, bytes(range(10, 20)))

    def test_failed_evidence_retries_without_inference_or_changing_events(self):
        import subprocess
        key, job = self.job('done')
        job.config.liveEvidence = True
        source = job.directory/'source'
        subprocess.run(['ffmpeg', '-v', 'error', '-f', 'lavfi', '-i',
                        'testsrc2=size=160x120:rate=15', '-t', '2', '-c:v', 'libx264',
                        '-f', 'mp4', str(source)], check=True)
        job.received_bytes = job.total_bytes = source.stat().st_size
        event = dict(kind='TAKE', t=1, liveKey='b'*24, confirmed=True, points=-1,
                     windows=[dict(start=0, end=2)])
        report = dict(frames=[], events=[event], elapsedSeconds=1, netPoints=-1)
        job_store.atomic_json(job.directory/'report.json', report)
        job.report_ready = True
        job.evidence = dict(errors=[0])
        (job.directory/'clips').mkdir()
        (job.directory/'clips'/'event-0.mp4').write_bytes(b'interrupted previous encode')
        with patch.object(api.executor, 'submit') as submit:
            response = self.client.post(f'/api/video-analysis/jobs/{key}/retry-evidence')
            self.assertEqual(response.status_code, 202)
            submit.assert_called_once_with(api.run, job, True)
        with patch('backend.pipeline.all_rack_pipeline.process_video') as inference:
            api.run(job, True)
            inference.assert_not_called()
        self.assertEqual(job.status, 'done')
        self.assertEqual(job.evidence['errors'], [])
        result = self.client.get(f'/api/video-analysis/jobs/{key}/result').json()
        self.assertEqual(result['netPoints'], -1)
        self.assertEqual({k: v for k, v in result['events'][0].items() if k != 'clip'}, event)
        self.assertEqual(job.proposals[event['liveKey']]['clip'], 'event-0.mp4')
        video = self.client.get(f'/api/video-analysis/jobs/{key}/clips/event-0.mp4', headers={'Range': 'bytes=0-15'})
        self.assertEqual(video.status_code, 206)
        self.assertEqual(video.content[4:8], b'ftyp')
