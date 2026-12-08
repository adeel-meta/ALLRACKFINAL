"""Small local inference service; no training stack or application database needed."""

from fastapi import FastAPI
from native_infer import router
from video_pipeline_api import router as video_router
from member_capture_api import router as member_capture_router

app = FastAPI(docs_url=None, redoc_url=None)
app.include_router(router)
app.include_router(video_router)
app.include_router(member_capture_router)
