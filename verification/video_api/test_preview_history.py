"""The live browser must be able to fetch a sample after newer samples arrive."""
import asyncio
from pathlib import Path
from tempfile import TemporaryDirectory
import shutil
import time
from types import SimpleNamespace
import unittest

from fastapi import HTTPException
from backend.video_pipeline_api import (
    Job, active_job, create, get_job, jobs, preview, remember_preview, run, stop_active_job, PREVIEW_HISTORY,
)


class PreviewHistoryTests(unittest.TestCase):
    def test_stop_only_targets_an_active_job_and_waits_for_worker_cleanup(self):
        class ConfigRequest:
            async def stream(self):
                yield b'{"sampleFps": 1}'

        with TemporaryDirectory() as root:
            path = Path(root)
            (path / 'running').mkdir()
            (path / 'done').mkdir()
            config = SimpleNamespace(equipmentOnly=False)
            running = Job(path / 'running', config, status='running',
                progress={'done': 5, 'total': 10, 'frame': {'private': True}})
            completed = Job(path / 'done', config, status='done')
            jobs['running-test'] = running
            jobs['completed-test'] = completed
            try:
                self.assertEqual(asyncio.run(active_job()), {'job': dict(id='running-test', status='running',
                    equipmentOnly=False, receivedBytes=0, totalBytes=None, done=5, total=10)})
                self.assertEqual(asyncio.run(stop_active_job('completed-test')), {'stopped': False})
                self.assertEqual(asyncio.run(stop_active_job('running-test')), {'stopped': True})
                self.assertEqual(asyncio.run(active_job())['job']['status'], 'stopping')
                with self.assertRaises(HTTPException) as blocking:
                    asyncio.run(create(ConfigRequest()))
                self.assertEqual(blocking.exception.status_code, 409)
                run(running)
                self.assertEqual(asyncio.run(active_job()), {'job': None})
                self.assertIs(get_job('completed-test'), completed)
            finally:
                jobs.pop('running-test', None)
                jobs.pop('completed-test', None)

    def test_discovery_clears_abandoned_uploads_and_reports_active_upload_progress(self):
        with TemporaryDirectory() as root:
            path = Path(root)
            (path / 'stale').mkdir()
            (path / 'upload').mkdir()
            config = SimpleNamespace(equipmentOnly=True)
            jobs['stale-test'] = Job(path / 'stale', config, status='uploading', created=time.monotonic() - 86401, upload_activity=time.monotonic() - 86401)
            jobs['upload-test'] = Job(path / 'upload', config, status='uploading', received_bytes=25, total_bytes=100)
            try:
                self.assertEqual(asyncio.run(active_job()), {'job': dict(id='upload-test', status='uploading',
                    equipmentOnly=True, receivedBytes=25, totalBytes=100, done=0, total=0)})
                self.assertNotIn('stale-test', jobs)
                self.assertEqual(asyncio.run(stop_active_job('upload-test')), {'stopped': True})
                self.assertEqual(asyncio.run(active_job()), {'job': None})
            finally:
                jobs.pop('stale-test', None)
                jobs.pop('upload-test', None)

    def test_a_finished_result_survives_the_next_job_creation(self):
        class ConfigRequest:
            async def stream(self):
                yield b'{"sampleFps": 1}'

        with TemporaryDirectory() as directory:
            completed = Job(Path(directory), object(), status='done')
            jobs['test-completed-job'] = completed
            newer = None
            try:
                newer = asyncio.run(create(ConfigRequest()))['id']
                self.assertIs(get_job('test-completed-job'), completed)
            finally:
                jobs.pop('test-completed-job', None)
                if newer is not None:
                    shutil.rmtree(jobs.pop(newer).directory)

    def test_recent_samples_survive_newer_frames_and_oldest_is_evicted(self):
        with TemporaryDirectory() as directory:
            job = Job(Path(directory), object())
            jobs['test-preview-history'] = job
            try:
                for done in range(1, PREVIEW_HISTORY + 2):
                    remember_preview(job, done, f'jpeg-{done}'.encode())
                with self.assertRaises(HTTPException) as error:
                    asyncio.run(preview('test-preview-history', 1))
                self.assertEqual(error.exception.status_code, 409)
                for done in (2, 17, PREVIEW_HISTORY + 1):
                    response = asyncio.run(preview('test-preview-history', done))
                    self.assertEqual(response.body, f'jpeg-{done}'.encode())
                    self.assertEqual(response.headers['x-analysis-sample'], str(done))
                self.assertEqual(len(job.previews), PREVIEW_HISTORY)
            finally:
                jobs.pop('test-preview-history', None)


if __name__ == '__main__':
    unittest.main()
