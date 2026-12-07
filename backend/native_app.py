"""Small local inference service; no training stack or application database needed."""

from fastapi import FastAPI
from native_infer import router

app = FastAPI(docs_url=None, redoc_url=None)
app.include_router(router)
