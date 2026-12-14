"""Small local inference service; no training stack or application database needed."""

from fastapi import FastAPI
from contextlib import asynccontextmanager
import fcntl
import asyncio
from backend.job_store import directory
from native_infer import router
from video_pipeline_api import router as video_router
from member_capture_api import router as member_capture_router

@asynccontextmanager
async def lifespan(app):
    from video_pipeline_api import restore_jobs, shutdown_jobs
    root = directory()
    root.mkdir(parents=True, exist_ok=True)
    with (root/'.worker.lock').open('a') as lease:
        # One inference process owns this job directory, including after redeploy.
        fcntl.flock(lease, fcntl.LOCK_EX | fcntl.LOCK_NB)
        restore_jobs()
        try:
            yield
        finally:
            await asyncio.to_thread(shutdown_jobs)


app = FastAPI(docs_url=None, redoc_url=None, lifespan=lifespan)
app.include_router(router)
app.include_router(video_router)
app.include_router(member_capture_router)
