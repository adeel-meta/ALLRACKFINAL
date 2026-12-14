"""Atomic, versioned job metadata; media stays beside its manifest on persistent storage."""
from dataclasses import asdict
import json
import os
from pathlib import Path
import tempfile
import time

ROOT = Path(__file__).resolve().parents[1]


def directory():
    return Path(os.environ.get('ALLRACK_JOB_DIR', ROOT / 'outputs' / 'video-jobs'))


def atomic_json(path, value):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    descriptor, temporary = tempfile.mkstemp(prefix=f'.{path.name}-', dir=path.parent)
    try:
        with os.fdopen(descriptor, 'w') as file:
            json.dump(value, file, allow_nan=False, separators=(',', ':'))
            file.flush()
            os.fsync(file.fileno())
        os.replace(temporary, path)
        directory_fd = os.open(path.parent, os.O_DIRECTORY)
        try:
            os.fsync(directory_fd)
        finally:
            os.close(directory_fd)
    finally:
        Path(temporary).unlink(missing_ok=True)


def save(job):
    if not job.durable:
        return
    atomic_json(job.directory / 'job.json', dict(
        version=1, updated=time.time(), config=asdict(job.config), member_gallery=job.member_gallery,
        status=job.status, stage=job.stage, progress=job.progress, report_ready=job.report_ready,
        proposals=job.proposals, evidence=job.evidence, error=job.error,
        received_bytes=job.received_bytes, total_bytes=job.total_bytes,
        received_ranges=job.received_ranges, streaming=job.streaming, upload_first=job.upload_first,
        source_identity=job.source_identity, recoverable=job.recoverable,
        model_manifest=job.model_manifest, marked_export=job.marked_export,
    ))


def summary(result):
    return {**{key: value for key, value in result.items() if key != 'frames'},
            'frames': [], 'sampleCount': len(result.get('frames', []))}
