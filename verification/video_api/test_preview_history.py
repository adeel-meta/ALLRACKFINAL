"""The live browser must be able to fetch a sample after newer samples arrive."""
import asyncio
from pathlib import Path
from tempfile import TemporaryDirectory
import shutil
import unittest

from fastapi import HTTPException
from backend.video_pipeline_api import Job, create, get_job, jobs, preview, remember_preview, PREVIEW_HISTORY


class PreviewHistoryTests(unittest.TestCase):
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
