"""Local video jobs. The authenticated console proxies this loopback service."""
from concurrent.futures import ThreadPoolExecutor
from collections import OrderedDict, deque
from dataclasses import dataclass, field
import json
import logging
from pathlib import Path
import re
import shutil
import tempfile
from threading import Condition, Event, Lock
import time
from uuid import uuid4
from hashlib import sha256
import os

from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import FileResponse, JSONResponse, Response
from starlette.requests import ClientDisconnect
from backend import job_store

router = APIRouter(prefix='/api/video-analysis')
executor = ThreadPoolExecutor(max_workers=1, thread_name_prefix='allrack-video')
export_executor = ThreadPoolExecutor(max_workers=1, thread_name_prefix='allrack-marked')
service_stopping = Event()
lock = Lock()
MAX_BYTES = 1024**3
PREVIEW_HISTORY = 32
PREVIEW_FRAME_HISTORY = 120


@dataclass
class Job:
    directory: Path
    config: object
    member_gallery: dict = field(default_factory=dict)
    created: float = field(default_factory=time.monotonic)
    status: str = 'created'
    report_ready: bool = False
    evidence: dict | None = None
    proposals: dict = field(default_factory=dict)
    cancelled: Event = field(default_factory=Event)
    progress: dict = field(default_factory=dict)
    preview_frames: deque = field(default_factory=lambda: deque(maxlen=PREVIEW_FRAME_HISTORY))
    live: dict = field(default_factory=lambda: {'events': [], 'log': []})
    previews: OrderedDict[int, bytes] = field(default_factory=OrderedDict)
    error: str | None = None
    received_bytes: int = 0
    total_bytes: int | None = None
    writing: bool = False
    active_writes: int = 0
    uploading_ranges: list = field(default_factory=list)
    upload_first: bool = False
    streaming: bool = False
    received_ranges: list = field(default_factory=list)
    range_changed: Condition = field(default_factory=Condition)
    upload_error: str | None = None
    upload_activity: float = field(default_factory=time.monotonic)
    durable: bool = False
    stage: str = 'uploading'
    recoverable: bool = False
    source_identity: str | None = None
    checkpoint_at: float = 0
    model_manifest: dict = field(default_factory=dict)
    marked_export: dict = field(default_factory=dict)
    marked_cancel: Event = field(default_factory=Event)


jobs = {}
FINISHED = frozenset({'done', 'failed', 'cancelled'})
ACTIVE = frozenset({'uploading', 'running', 'stopping'})
MARKED_ACTIVE = frozenset({'queued', 'encoding'})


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
        age = time.monotonic() - max(job.created, job.upload_activity)
        if not job.writing and job.marked_export.get('status') not in MARKED_ACTIVE and ((job.status in ('created', 'uploading') and age > 24*3600) or (
                job.status in FINISHED and age > 48*3600)):
            discard(key, job)


def restore_jobs():
    """Recover artifacts and uploads; never pretend an interrupted tracker continued."""
    root = job_store.directory()
    root.mkdir(parents=True, exist_ok=True)
    for path in root.glob('*/job.json'):
        key = path.parent.name
        if not re.fullmatch(r'[a-f0-9]{32}', key) or path.parent.is_symlink():
            continue
        try:
            data = json.loads(path.read_text())
            if data.pop('version') != 1:
                continue
            age = max(0, time.time() - data.pop('updated'))
            config = config_type()(**data.pop('config'))
            data['member_gallery'] = {int(member): files for member, files in data.get('member_gallery', {}).items()}
            job = Job(path.parent, config, **data, durable=True)
            job.created = job.upload_activity = time.monotonic() - age
            if job.status in ('running', 'stopping'):
                job.status, job.stage = 'failed', 'interrupted'
                job.recoverable = (job.directory/'source').is_file() and job.received_bytes == job.total_bytes
                job.error = 'Analysis was interrupted by a service restart. Retry this job to analyse the saved video.'
                job_store.save(job)
            if job.marked_export.get('status') in MARKED_ACTIVE:
                job.marked_export = dict(status='failed', error='Export was interrupted. Prepare it again from the saved analysis.')
                job_store.save(job)
            jobs[key] = job
        except (OSError, ValueError, TypeError, KeyError):
            logging.exception('Could not restore video job %s', key)
    with lock:
        remove_expired_jobs()


def shutdown_jobs():
    service_stopping.set()
    executor.shutdown(wait=True)
    export_executor.shutdown(wait=True)


def request_stop(key, job):
    """Called with the job lock held. Keep the worker reserved through cancellation."""
    job.cancelled.set()
    with job.range_changed:
        job.range_changed.notify_all()
    if job.status in ('running', 'stopping'):
        job.status = 'stopping'
    else:
        job.status = 'cancelled'
        if not job.writing:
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
    from backend.pipeline.all_rack_pipeline import ROOT, MODEL_PATHS, inference_threads
    missing = [name for name in MODEL_PATHS[:3] if not (ROOT/name).is_file()]
    missing += [name for name in ('ffmpeg', 'ffprobe') if shutil.which(name) is None]
    root = job_store.directory()
    try:
        root.mkdir(parents=True, exist_ok=True)
        with tempfile.TemporaryFile(dir=root):
            pass
    except OSError:
        missing.append('writable job storage')
    return JSONResponse({'ok': not missing, 'engine': 'python-botsort', 'missing': missing,
                         'provider': 'CPUExecutionProvider', 'inferenceThreads': inference_threads()},
                        status_code=503 if missing else 200)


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
        upload_first = document.pop('uploadFirst', False)
        source_identity = document.pop('sourceIdentity', None)
        if source_identity is not None and (not isinstance(source_identity, str) or len(source_identity) > 1024):
            raise ValueError('Invalid source identity.')
        if type(upload_first) is not bool:
            raise ValueError('Invalid upload mode.')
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
        if len(jobs) >= 12:
            raise HTTPException(409, 'Job storage is full. Release an older saved job before uploading another.')
        key = uuid4().hex
        directory = job_store.directory()/key
        directory.mkdir(parents=True, exist_ok=False)
        jobs[key] = Job(directory, config, gallery, upload_first=upload_first,
                        durable=True, source_identity=source_identity,
                        model_manifest=json.loads((job_store.ROOT/'model-manifest.json').read_text()))
        job_store.save(jobs[key])
    return {'id': key, 'streamSource': True, 'deferredInference': upload_first,
            'backgroundEvents': config.liveEvidence and not config.equipmentOnly}


def remember_preview(job, done, jpeg):
    # The browser polls progress and fetches JPEGs asynchronously. Keep a
    # bounded history so a newer sample does not invalidate an in-flight URL.
    with lock:
        job.previews[done] = jpeg
        while len(job.previews) > PREVIEW_HISTORY:
            job.previews.popitem(last=False)


def run(job, evidence_only=False):
    from backend.marked_video import overlay_row
    from backend.pipeline.all_rack_pipeline import process_video
    from backend.pipeline.member_recognition import MemberRecognition
    from backend.streaming_source import serve_source
    marked_rows = None
    partial_marks = job.directory / '.marked-frames-partial'

    def close_marked_rows(*, keep=False):
        nonlocal marked_rows
        if marked_rows is None:
            return
        try:
            marked_rows.close()
            if keep:
                partial_marks.replace(job.directory / 'marked-frames.jsonl')
            else:
                partial_marks.unlink(missing_ok=True)
        except OSError:
            logging.exception('Could not retain dense export markings; the report remains available')
        finally:
            marked_rows = None

    def check_cancel():
        if service_stopping.is_set():
            raise RuntimeError('Analysis interrupted by service shutdown.')
        if job.cancelled.is_set():
            raise InterruptedError('Cancelled')

    def progress(frame, done, total, skipped, elapsed, *, estimated_total=False):
        if marked_rows is not None:
            try:
                marked_rows.write(json.dumps(overlay_row(frame), separators=(',', ':')) + '\n')
            except OSError:
                logging.exception('Could not store dense export markings; the report remains available')
                close_marked_rows()
        current = dict(frame=frame, done=done, total=total, skipped=skipped, elapsedSeconds=elapsed)
        entry = dict(done=done, frame=frame)
        with lock:
            job.preview_frames.append(entry)
            if getattr(job.config, 'uses_native_frames', False):
                current.update(sourceFrames=True, estimatedTotal=estimated_total, framesComplete=not estimated_total,
                               preview=entry if done in job.previews else job.progress.get('preview'))
            job.progress = current
            if time.monotonic() - job.checkpoint_at > 5:
                job_store.save(job)
                job.checkpoint_at = time.monotonic()

    def stage(value):
        with lock:
            job.stage = value
            job_store.save(job)

    def preview(done, jpeg):
        remember_preview(job, done, jpeg)

    def live(snapshot):
        job.live = snapshot

    def publish_clip(event):
        with lock:
            check_cancel()
            job.proposals[event['liveKey']] = event
            job_store.save(job)

    def publish_report(report):
        check_cancel()
        job_store.atomic_json(job.directory/'report.json', report)
        job_store.atomic_json(job.directory/'report-summary.json', job_store.summary(report))
        job.report_ready = True
        stage('report_ready')

    try:
        check_cancel()
        if evidence_only:
            from backend.evidence_recovery import retry_evidence
            stage('completing_evidence')
            result = retry_evidence(job.directory, check_cancel)
        else:
            stage('analysing')
            if job.config.uses_native_frames and not job.config.equipmentOnly:
                try:
                    marked_rows = partial_marks.open('w')
                except OSError:
                    logging.exception('Could not open dense export markings; continuing analysis')
            recognition = None if job.config.equipmentOnly else MemberRecognition(job.member_gallery)
            options = dict(clip_dir=job.directory/'clips', progress=progress,
                           preview=preview if job.config.previewJpeg else None, stage=stage,
                           live=live, report_ready=publish_report, check_cancel=check_cancel,
                           live_evidence=publish_clip, member_recognition=recognition)
            if job.streaming and not job.upload_first:
                def wait_for_upload():
                    with job.range_changed:
                        while job.received_bytes != job.total_bytes:
                            check_cancel()
                            if job.upload_error:
                                raise RuntimeError(job.upload_error)
                            if time.monotonic() - job.upload_activity > 180:
                                raise RuntimeError('Video upload stalled.')
                            job.range_changed.wait(timeout=1)
                with serve_source(job) as url:
                    result = process_video(job.directory/'source', job.config, stream_url=url,
                                           wait_for_upload=wait_for_upload, **options)
            else:
                result = process_video(job.directory/'source', job.config, **options)
        check_cancel()
        close_marked_rows(keep=True)
        job_store.atomic_json(job.directory/'result.json', result)
        job_store.atomic_json(job.directory/'result-summary.json', job_store.summary(result))
        with lock:
            check_cancel()
            job.created = time.monotonic()
            if job.report_ready:
                job.evidence = dict(clips=[event.get('clip') for event in result['events']],
                                    errors=result.get('evidenceErrors', []), elapsedSeconds=result['elapsedSeconds'])
            if job.config.liveEvidence:
                final = {}
                for event in result['events']:
                    key = event.get('liveKey')
                    if not key or not event.get('confirmed') or event['kind'] not in ('TAKE', 'RETURN', 'MISSING'):
                        continue
                    early = job.proposals.get(key)
                    if not event.get('clip') and early:
                        event = dict(event, clip=early['clip'], windows=early['windows'])
                    final[key] = event
                job.proposals = final
            job.status = 'done'
            job.stage = 'complete'
            job.recoverable = False
    except InterruptedError:
        job.status = 'cancelled'
    except Exception:
        if job.cancelled.is_set():
            job.status = 'cancelled'
            return
        logging.exception('Python video job failed')
        job.error = job.upload_error or ('The report is ready, but event videos could not be finalized.'
                                         if job.report_ready else 'Video analysis failed. Check the backend log.')
        job.status = 'failed'
        job.stage = 'failed'
        job.recoverable = job.received_bytes == job.total_bytes and (job.directory/'source').is_file()
    finally:
        close_marked_rows()
        job.created = time.monotonic()
        with job.range_changed:
            job.range_changed.notify_all()
        with lock:
            for key, current in list(jobs.items()):
                if current is job:
                    if job.cancelled.is_set() and not job.writing:
                        discard(key, job)
                    else:
                        job_store.save(job)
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
        if job.writing or job.streaming or job.status not in ('created', 'uploading') or start != job.received_bytes:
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
        with lock:
            job.writing = False
            if job.cancelled.is_set() and jobs.get(key) is job:
                discard(key, job)
    with lock:
        job.received_bytes += size
        if job.cancelled.is_set():
            job.status = 'cancelled'
            raise HTTPException(409, 'Upload cancelled.')
        if total is not None and job.received_bytes < total:
            job.created = time.monotonic()
            job_store.save(job)
            return {'status': 'uploading', 'received': job.received_bytes}
        job.total_bytes = job.received_bytes
        job.status = 'running'
        job_store.save(job)
        executor.submit(run, job)
        return {'status': 'running', 'received': job.received_bytes}


@router.put('/jobs/{key}/stream-source', status_code=202)
async def stream_source(key: str, request: Request):
    """Commit disjoint ranges, starting inference at the configured boundary."""
    job = get_job(key)
    match = re.fullmatch(r'bytes (\d+)-(\d+)/(\d+)', request.headers.get('content-range', ''))
    if not match:
        raise HTTPException(400, 'Invalid upload range.')
    start, end, total = map(int, match.groups())
    if start > end or end >= total or total > MAX_BYTES:
        raise HTTPException(413 if total > MAX_BYTES else 400, 'Invalid video size or upload range.')
    with lock:
        committed = any(left <= start and end + 1 <= right for left, right in job.received_ranges)
    if committed:
        # A lost acknowledgement must not require another upload or corrupt a committed range.
        count = 0
        with (job.directory/'source').open('rb') as saved:
            saved.seek(start)
            async for data in request.stream():
                count += len(data)
                if count > end - start + 1 or saved.read(len(data)) != data:
                    raise HTTPException(409, 'This range contains different video bytes.')
        if count != end - start + 1 or total != job.total_bytes:
            raise HTTPException(409, 'Upload range does not match the saved source.')
        job.upload_activity = time.monotonic()
        job_store.save(job)
        return {'status': job.status, 'received': job.received_bytes}
    with lock:
        if job.status not in ('created', 'uploading', 'running') or (job.status != 'created' and not job.streaming):
            raise HTTPException(409, 'Video upload is unavailable.')
        if job.total_bytes is not None and total != job.total_bytes:
            raise HTTPException(409, 'Video size changed during upload.')
        if any(start < right and end + 1 > left for left, right in
               [*job.received_ranges, *job.uploading_ranges]):
            raise HTTPException(409, 'Video upload range overlaps received data.')
        if job.status == 'created' and start != 0:
            raise HTTPException(409, 'The first upload range must start at zero.')
        if any(other is not job and other.status in ACTIVE for other in jobs.values()):
            raise HTTPException(409, 'A video job is already active.')
        job.streaming = True
        if job.status == 'created':
            job.status = 'uploading'
        job.total_bytes = total
        job.uploading_ranges.append((start, end + 1))
        job.active_writes += 1
        job.writing = True
        job.upload_activity = time.monotonic()
    size = 0
    digest = sha256()
    try:
        path = job.directory / 'source'
        with path.open('r+b' if path.exists() else 'w+b') as file:
            file.seek(start)
            async for data in request.stream():
                if job.cancelled.is_set() or job.status in FINISHED:
                    raise HTTPException(409, 'Upload cancelled or analysis stopped.')
                size += len(data)
                if start + size > end + 1:
                    raise HTTPException(413, 'Video exceeds declared upload range.')
                file.write(data)
                digest.update(data)
                job.upload_activity = time.monotonic()
            if size != end - start + 1:
                raise HTTPException(400, 'Video upload is empty or incomplete.')
            file.flush()
            os.fsync(file.fileno())
        expected_digest = request.headers.get('x-chunk-sha256')
        if expected_digest and digest.hexdigest() != expected_digest:
            raise HTTPException(422, 'Upload chunk checksum did not match. Retry this range.')
        with lock:
            if job.cancelled.is_set() or job.status in FINISHED:
                raise HTTPException(409, 'Upload cancelled or analysis stopped.')
            with job.range_changed:
                merged = []
                for left, right in sorted([*job.received_ranges, (start, end + 1)]):
                    if merged and left == merged[-1][1]:
                        merged[-1] = (merged[-1][0], right)
                    else:
                        merged.append((left, right))
                job.received_ranges = merged
                job.received_bytes += size
                job.upload_activity = time.monotonic()
                job.range_changed.notify_all()
            if job.status == 'uploading' and (not job.upload_first or job.received_bytes == total):
                job.status = 'running'
                job.stage = 'analysing'
                job_store.save(job)
                executor.submit(run, job)
            else:
                job_store.save(job)
            return {'status': job.status, 'received': job.received_bytes}
    except (ClientDisconnect, HTTPException, OSError) as error:
        # The range was never committed; a running reader must not consume it.
        if not job.cancelled.is_set() and job.status not in FINISHED and not job.upload_first:
            job.upload_error = 'Video upload could not be saved.'
            with job.range_changed:
                job.range_changed.notify_all()
            if job.status == 'uploading':
                job.error = job.upload_error
                job.status = 'failed'
        if isinstance(error, HTTPException):
            raise
        raise HTTPException(400, 'Video upload could not be saved.') from error
    finally:
        with lock:
            job.uploading_ranges.remove((start, end + 1))
            job.active_writes -= 1
            job.writing = job.active_writes > 0
            if job.cancelled.is_set() and not job.writing and jobs.get(key) is job and job.status == 'cancelled':
                discard(key, job)


@router.get('/jobs/{key}')
async def status(key: str, after: int | None = None):
    job = get_job(key)
    live = job.live
    with lock:
        feed = {} if after is None else {'previewFrames': [row for row in job.preview_frames if row['done'] > after]}
        return dict(status=job.status, progress=job.progress, error=job.error,
                    stage=job.stage, recoverable=job.recoverable, streaming=job.streaming,
                    backgroundEvents=job.config.liveEvidence and not job.config.equipmentOnly,
                    uploadFirst=job.upload_first, sourceIdentity=job.source_identity,
                    liveEvents=live['events'], liveLog=live['log'],
                    receivedBytes=job.received_bytes, totalBytes=job.total_bytes,
                    receivedRanges=job.received_ranges, reportReady=job.report_ready, evidence=job.evidence, **feed)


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
    return FileResponse(path, media_type=content_type, headers={'Cache-Control': 'no-store'})


@router.get('/jobs/{key}/result')
async def result(key: str, view: str | None = None):
    job = get_job(key)
    if job.status != 'done':
        raise HTTPException(409,'Analysis results are unavailable.')
    return download(job.directory/('result-summary.json' if view == 'summary' else 'result.json'),'application/json')


@router.get('/jobs/{key}/report')
async def analysis_report(key: str, view: str | None = None):
    job = get_job(key)
    if not job.report_ready:
        raise HTTPException(409, 'Analysis report is unavailable.')
    return download(job.directory/('report-summary.json' if view == 'summary' else 'report.json'), 'application/json')


@router.get('/jobs/{key}/proposals')
async def proposals(key: str):
    job = get_job(key)
    with lock:
        return dict(status=job.status, events=list(job.proposals.values()), reportReady=job.report_ready,
                    error=job.error, recoverable=job.recoverable)


def run_marked_export(job, options):
    from backend.marked_video import encode

    def check_cancel():
        if service_stopping.is_set():
            raise RuntimeError('The backend stopped while encoding.')
        if job.marked_cancel.is_set():
            raise InterruptedError('Marked video export cancelled.')

    def update_progress(percent):
        with lock:
            job.marked_export['percent'] = percent

    try:
        with lock:
            job.marked_export['status'] = 'encoding'
        encode(job.directory, job.config, options, update_progress, check_cancel)
        state = dict(status='ready', percent=100, options=options)
    except InterruptedError:
        state = dict(status='cancelled')
    except Exception:
        logging.exception('Marked video export failed for %s', job.directory.name)
        state = dict(status='failed', error='Marked video could not be encoded. The report is still saved. Try preparing the video again.')
    with lock:
        job.marked_export = state
        job.created = time.monotonic()
        job_store.save(job)


@router.get('/jobs/{key}/marked-video')
async def marked_video_status(key: str):
    job = get_job(key)
    with lock:
        return JSONResponse(job.marked_export or {'status': 'idle'}, headers={'Cache-Control': 'no-store'})


@router.post('/jobs/{key}/marked-video', status_code=202)
async def prepare_marked_video(key: str, request: Request):
    job = get_job(key)
    options = dict(showBoxes=True, showZones=True, steadyBoxes=True)
    raw = bytearray()
    async for part in request.stream():
        raw.extend(part)
        if len(raw) > 1024:
            raise HTTPException(413, 'Export settings are too large.')
    try:
        requested = json.loads(raw) if raw else {}
        if not isinstance(requested, dict) or any(key not in options or type(value) is not bool
                                                   for key, value in requested.items()):
            raise ValueError
        options.update(requested)
    except ValueError as error:
        raise HTTPException(422, 'Invalid marked video settings.') from error

    with lock:
        if jobs.get(key) is not job:
            raise HTTPException(404, 'Video job expired or not found.')
        if job.status != 'done' or not (job.directory / 'result.json').is_file():
            raise HTTPException(409, 'Wait for this analysis to finish before preparing the marked video.')
        if not (job.directory / 'source').is_file():
            raise HTTPException(409, 'The source video for this run is no longer on the server.')
        state = job.marked_export.get('status')
        if state in MARKED_ACTIVE or (state == 'ready' and job.marked_export.get('options') == options
                                      and (job.directory / 'marked-video.mp4').is_file()):
            return job.marked_export
        if any(other.marked_export.get('status') in MARKED_ACTIVE for other in jobs.values()):
            raise HTTPException(409, 'Another marked video is encoding. Try again when it finishes.')
        job.marked_cancel.clear()
        job.marked_export = dict(status='queued', percent=0, options=options)
        job_store.save(job)
        export_executor.submit(run_marked_export, job, options)
        return job.marked_export


@router.delete('/jobs/{key}/marked-video', status_code=202)
async def cancel_marked_video(key: str):
    job = get_job(key)
    with lock:
        if job.marked_export.get('status') in MARKED_ACTIVE:
            job.marked_cancel.set()
    return {'ok': True}


@router.get('/jobs/{key}/marked-video/file')
async def download_marked_video(key: str):
    job = get_job(key)
    output = job.directory / 'marked-video.mp4'
    if job.marked_export.get('status') != 'ready' or not output.is_file():
        raise HTTPException(409, 'Marked video is not ready for download.')
    return FileResponse(output, media_type='video/mp4', filename=f'all-rack-{key[:8]}-marked.mp4',
                        headers={'Cache-Control': 'no-store'})


@router.post('/jobs/{key}/retry-evidence', status_code=202)
async def retry_evidence_job(key: str):
    job = get_job(key)
    with lock:
        if job.status == 'done' and not (job.evidence or {}).get('errors'):
            return {'id': key, 'status': 'done'}
        if job.status not in ('done', 'failed') or not job.report_ready:
            raise HTTPException(409, 'Verified results are not ready for evidence retry.')
        if any(other.status in ACTIVE for other in jobs.values()):
            raise HTTPException(409, 'Finish the current active job before retrying evidence.')
        if not (job.directory/'source').is_file() or (job.directory/'source').stat().st_size != job.total_bytes:
            raise HTTPException(409, 'The retained source is unavailable. Upload the video again.')
        job.error, job.recoverable = None, False
        job.cancelled.clear()
        job.status, job.stage = 'running', 'completing_evidence'
        job_store.save(job)
        executor.submit(run, job, True)
    return {'id': key, 'status': 'running'}


@router.post('/jobs/{key}/retry', status_code=202)
async def retry(key: str):
    job = get_job(key)
    with lock:
        if job.status != 'failed' or not job.recoverable:
            raise HTTPException(409, 'This job cannot be retried from a saved source.')
        if job.model_manifest and job.model_manifest != json.loads((job_store.ROOT/'model-manifest.json').read_text()):
            raise HTTPException(409, 'Models changed since this run. Start a new run to use the updated models.')
        if any(other.status in ACTIVE for other in jobs.values()):
            raise HTTPException(409, 'Stop the current active job before retrying this video.')
        if not (job.directory/'source').is_file() or (job.directory/'source').stat().st_size != job.total_bytes:
            raise HTTPException(409, 'The saved source is incomplete. Upload the video again.')
        shutil.rmtree(job.directory/'clips', ignore_errors=True)
        for filename in ('report.json', 'report-summary.json', 'result.json', 'result-summary.json',
                         'marked-frames.jsonl', '.marked-frames-partial'):
            (job.directory/filename).unlink(missing_ok=True)
        job.error, job.upload_error = None, None
        job.progress, job.proposals, job.evidence = {}, {}, None
        job.report_ready, job.recoverable = False, False
        job.preview_frames.clear()
        job.previews.clear()
        job.cancelled.clear()
        job.status, job.stage = 'running', 'analysing'
        job_store.save(job)
        executor.submit(run, job)
    return {'id': key, 'status': 'running'}


@router.get('/jobs/{key}/clips/{name}')
async def clip(key: str, name: str):
    job = get_job(key)
    live = re.fullmatch(r'live-[0-9a-f]{24}\.mp4', name)
    completed = job.status == 'done' and re.fullmatch(r'event-[0-9]+\.mp4', name)
    if not live and not completed:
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
            if job.marked_export.get('status') in MARKED_ACTIVE:
                raise HTTPException(409, 'Cancel the marked video export before deleting the analysis.')
            request_stop(key, job)
    return JSONResponse({'ok': True}, status_code=202)
