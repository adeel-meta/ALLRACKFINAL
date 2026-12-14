"""Retry only delivery encoding using the already-verified event windows."""
import json
import logging
from pathlib import Path
import time
from uuid import uuid4


def retry_evidence(directory, check_cancel):
    from backend.pipeline.all_rack_pipeline import encode_evidence

    directory = Path(directory)
    report = directory/'result.json'
    if not report.is_file():
        report = directory/'report.json'
    result = json.loads(report.read_text())
    clips = directory/'clips'
    clips.mkdir(exist_ok=True)
    started = time.monotonic()
    errors = []
    for index, event in enumerate(result['events']):
        check_cancel()
        windows = event.get('windows')
        if not windows:
            continue
        name = event.get('clip')
        if name and Path(name).name == name and (clips/name).is_file() and (clips/name).stat().st_size:
            continue
        name = f'event-{index}.mp4'
        temporary = clips/f'.retry-{uuid4().hex}.mp4'
        try:
            encode_evidence(directory/'source', windows, temporary, check_cancel)
            check_cancel()
            temporary.replace(clips/name)
            event['clip'] = name
        except InterruptedError:
            raise
        except Exception:
            logging.exception('Could not retry evidence for event %s', index)
            event.pop('clip', None)
            errors.append(index)
        finally:
            temporary.unlink(missing_ok=True)
    result['evidenceErrors'] = errors
    result['elapsedSeconds'] = round(result.get('elapsedSeconds', 0) + time.monotonic()-started, 3)
    return result
