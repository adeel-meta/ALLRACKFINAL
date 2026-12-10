"""Local video jobs. The authenticated console proxies this loopback service."""
from concurrent.futures import ThreadPoolExecutor
from collections import OrderedDict
from dataclasses import dataclass, field
import json
import logging
from pathlib import Path
import re
import shutil
import tempfile
from threading import Event, Lock
import time
from uuid import uuid4

from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import JSONResponse, Response, StreamingResponse
from starlette.requests import ClientDisconnect

router = APIRouter(prefix='/api/video-analysis')
executor = ThreadPoolExecutor(max_workers=1, thread_name_prefix='allrack-video')
lock = Lock()
MAX_BYTES = 1024**3
PREVIEW_HISTORY = 32


@dataclass
class Job:
    directory: Path
    config: object
    member_gallery: dict = field(default_factory=dict)
    created: float = field(default_factory=time.monotonic)
    status: str = 'created'
    cancelled: Event = field(default_factory=Event)
    progress: dict = field(default_factory=dict)
    previews: OrderedDict[int, bytes] = field(default_factory=OrderedDict)
    error: str | None = None
    received_bytes: int = 0
    total_bytes: int | None = None
    writing: bool = False


jobs = {}
FINISHED = frozenset({'done', 'failed', 'cancelled'})
ACTIVE = frozenset({'uploading', 'running', 'stopping'})


def discard(key, job):
    jobs.pop(key, None)
    shutil.rmtree(job.directory, ignore_errors=True)


def get_job(key):
    with lock:
        job = jobs.get(key)
    if job is None:
        raise HTTPException(404, 'Video job expired or not found.')
    return job


def remove_expired_jobs():
    """Called with the job lock held."""
    for key, job in list(jobs.items()):
        age = time.monotonic() - job.created
        if (job.status in ('created', 'uploading') and not job.writing and age > 2*60) or (
                job.status in FINISHED and age > 2*3600):
            discard(key, job)


def request_stop(key, job):
    """Called with the job lock held. Keep the worker reserved through cancellation."""
    job.cancelled.set()
    if job.status in ('running', 'stopping'):
        job.status = 'stopping'
    else:
        job.status = 'cancelled'
        discard(key, job)


def config_type():
    try:
        from backend.pipeline.all_rack_pipeline import Config
        return Config
    except ImportError as error:
        raise HTTPException(503, f'Python video analysis dependency unavailable: {error.name}') from error


@router.get('/health')
async def health():
    config_type()
    return {'ok': True, 'engine': 'python-botsort'}


@router.get('/calibration/cam04')
async def cam04_calibration():
    from backend.pipeline.all_rack_pipeline import camera_calibration
    return camera_calibration()


@router.get('/active-job')
async def active_job():
    with lock:
        remove_expired_jobs()
        for key, job in jobs.items():
            if job.status in ACTIVE:
                progress = job.progress
                return {'job': dict(id=key, status=job.status, equipmentOnly=job.config.equipmentOnly,
                    receivedBytes=job.received_bytes, totalBytes=job.total_bytes,
                    done=progress.get('done', 0), total=progress.get('total', 0))}
    return {'job': None}


@router.delete('/active-job/{key}')
async def stop_active_job(key: str):
    with lock:
        job = jobs.get(key)
        if job is None or job.status not in ACTIVE:
            return {'stopped': False}
        request_stop(key, job)
    return {'stopped': True}


@router.post('/jobs', status_code=201)
async def create(request: Request):
    from backend.pipeline.member_recognition import gallery_files

    Config = config_type()
    body = bytearray()
    async for part in request.stream():
        body.extend(part)
        if len(body) > 1024 * 1024:
            raise HTTPException(413, 'Analysis configuration exceeds 1 MiB.')
    try:
        document = json.loads(body)
        if not isinstance(document, dict):
            raise ValueError('Expected an analysis configuration.')
        gallery = gallery_files(document.pop('memberGallery', []))
        config = Config(**document)
    except (ValueError, TypeError, KeyError) as error:
        raise HTTPException(422, 'Invalid analysis configuration.') from error
    if config.personRecovery and not config.equipmentOnly:
        from backend.pipeline.all_rack_pipeline import MODEL_PATHS, ROOT
        if not (ROOT / MODEL_PATHS[3]).is_file():
            raise HTTPException(503, 'Person detail model is missing on the analysis server.')
    with lock:
        remove_expired_jobs()
        if any(job.status in ACTIVE for job in jobs.values()):
            raise HTTPException(409, 'A video job is already active. Stop it before starting another.')
        # Completed results remain available for reconnecting. Active jobs
        # are never evicted to make room for a new one.
        while len(jobs) >= 12:
            eligible = [(job.created, key, job) for key, job in jobs.items()
                        if job.status not in ACTIVE]
            if not eligible:
                raise HTTPException(409, 'A video job is already active.')
            _, key, job = min(eligible)
            discard(key, job)
        key = uuid4().hex
        jobs[key] = Job(Path(tempfile.mkdtemp(prefix='allrack-video-')), config, gallery)
    return {'id': key}


def remember_preview(job, done, jpeg):
    # The browser polls progress and fetches JPEGs asynchronously. Keep a
    # bounded history so a newer sample does not invalidate an in-flight URL.
    with lock:
        job.previews[done] = jpeg
        while len(job.previews) > PREVIEW_HISTORY:
            job.previews.popitem(last=False)


def run(job):
    from backend.pipeline.all_rack_pipeline import process_video
    from backend.pipeline.member_recognition import MemberRecognition

    def check_cancel():
        if job.cancelled.is_set():
            raise InterruptedError('Cancelled')

    def progress(frame, done, total, skipped, elapsed):
        job.progress = dict(frame=frame, done=done, total=total, skipped=skipped, elapsedSeconds=elapsed)

    def preview(done, jpeg):
        remember_preview(job, done, jpeg)

    try:
        check_cancel()
        recognition = None if job.config.equipmentOnly else MemberRecognition(job.member_gallery)
        result = process_video(job.directory/'source',job.config,clip_dir=job.directory/'clips',
                               progress=progress,preview=preview,check_cancel=check_cancel,member_recognition=recognition)
        check_cancel()
        with (job.directory/'result.json').open('x') as file:
            json.dump(result,file,separators=(',',':'),allow_nan=False)
        with lock:
            check_cancel()
            job.created = time.monotonic()
            job.status = 'done'
    except InterruptedError:
        job.status = 'cancelled'
    except Exception:
        logging.exception('Python video job failed')
        job.error = 'Video analysis failed. Check the local backend log.'
        job.status = 'failed'
    finally:
        (job.directory/'source').unlink(missing_ok=True)
        job.created = time.monotonic()
        with lock:
            for key, current in list(jobs.items()):
                if current is job:
                    if job.cancelled.is_set():
                        discard(key, job)
                    break


@router.put('/jobs/{key}/source', status_code=202)
async def source(key: str, request: Request):
    job = get_job(key)
    content_range = request.headers.get('content-range')
    if content_range:
        match = re.fullmatch(r'bytes (\d+)-(\d+)/(\d+)', content_range)
        if not match:
            raise HTTPException(400, 'Invalid upload range.')
        start, end, total = map(int, match.groups())
        if start > end or total > MAX_BYTES or end >= total:
            raise HTTPException(413 if total > MAX_BYTES else 400, 'Invalid video size or upload range.')
    else:
        start, end, total = 0, None, None
    with lock:
        if job.writing or job.status not in ('created', 'uploading') or start != job.received_bytes:
            raise HTTPException(409, 'Video upload is out of order or already complete.')
        if job.total_bytes is not None and total != job.total_bytes:
            raise HTTPException(409, 'Video size changed during upload.')
        if any(other is not job and other.status in ACTIVE for other in jobs.values()):
            raise HTTPException(409, 'A video job is already active.')
        job.status = 'uploading'
        job.total_bytes = total
        job.writing = True
        job.created = time.monotonic()
    size = 0
    try:
        with (job.directory/'source').open('xb' if start == 0 else 'ab') as file:
            async for data in request.stream():
                if job.cancelled.is_set():
                    raise HTTPException(409, 'Upload cancelled.')
                size += len(data)
                if start + size > MAX_BYTES or (end is not None and start + size > end + 1):
                    raise HTTPException(413, 'Video exceeds 1 GiB or declared upload range.')
                file.write(data)
        if not size or (end is not None and start + size != end + 1):
            raise HTTPException(400, 'Video upload is empty or incomplete.')
    except (ClientDisconnect, HTTPException, OSError) as error:
        (job.directory/'source').unlink(missing_ok=True)
        job.status = 'cancelled' if job.cancelled.is_set() else 'failed'
        job.error = 'Video upload could not be saved.'
        if isinstance(error,HTTPException):
            raise
        raise HTTPException(400,job.error) from error
    finally:
        job.writing = False
    with lock:
        job.received_bytes += size
        if job.cancelled.is_set():
            job.status = 'cancelled'
            raise HTTPException(409, 'Upload cancelled.')
        if total is not None and job.received_bytes < total:
            job.created = time.monotonic()
            return {'status': 'uploading', 'received': job.received_bytes}
        job.status = 'running'
        executor.submit(run, job)
        return {'status': 'running', 'received': job.received_bytes}


@router.get('/jobs/{key}')
async def status(key: str):
    job = get_job(key)
    return dict(status=job.status, progress=job.progress, error=job.error)


@router.get('/jobs/{key}/preview/{done}')
async def preview(key: str, done: int):
    job = get_job(key)
    with lock:
        jpeg = job.previews.get(done)
    if jpeg is None:
        raise HTTPException(409, 'Preview sample is not available in the recent frame history.')
    return Response(jpeg, media_type='image/jpeg',
                    headers={'Cache-Control': 'no-store', 'X-Analysis-Sample': str(done)})


def download(path, content_type):
    async def chunks():
        with path.open('rb') as file:
            while chunk := file.read(64 * 1024):
                yield chunk
    return StreamingResponse(chunks(), media_type=content_type,
                             headers={'Content-Length': str(path.stat().st_size), 'Cache-Control': 'no-store'})


@router.get('/jobs/{key}/result')
async def result(key: str):
    job = get_job(key)
    if job.status != 'done':
        raise HTTPException(409,'Analysis results are unavailable.')
    return download(job.directory/'result.json','application/json')


@router.get('/jobs/{key}/clips/{name}')
async def clip(key: str, name: str):
    job = get_job(key)
    if job.status != 'done' or not re.fullmatch(r'event-[0-9]+\.mp4', name):
        raise HTTPException(404,'Event clip not found.')
    path = job.directory/'clips'/name
    if not path.is_file():
        raise HTTPException(404,'Event clip not found.')
    return download(path,'video/mp4')


@router.delete('/active-jobs')
async def cancel_active_jobs():
    """Drop orphan jobs when the browser reloads and loses the job id."""
    cancelled = []
    with lock:
        for key, job in list(jobs.items()):
            if job.status not in ACTIVE and job.status != 'created':
                continue
            request_stop(key, job)
            cancelled.append(key)
    return {'ok': True, 'cancelled': cancelled}


@router.delete('/jobs/{key}')
async def cancel(key: str):
    with lock:
        job = jobs.get(key)
        if job is not None:
            request_stop(key, job)
    return JSONResponse({'ok': True}, status_code=202)
