"""Native ONNX sessions used by the recovered Operator Console."""

import asyncio
import hashlib
import json
from collections import OrderedDict
from importlib.util import find_spec
from pathlib import Path

from fastapi import APIRouter, HTTPException, Request, Response
from starlette.concurrency import run_in_threadpool
from starlette.requests import ClientDisconnect

router = APIRouter()
sessions = OrderedDict()
create_lock = asyncio.Lock()
MAX_SESSIONS = 8
MAX_MODEL_BYTES = 128_000_000
MAX_INPUT_BYTES = 32_000_000
THREADS = 2
ROOT = Path(__file__).resolve().parent.parent
MANIFEST = json.loads((ROOT / "model-manifest.json").read_text())
BUNDLED = {model["sha256"]: ROOT / model["file"] for model in MANIFEST.values()}


def cached(id: str):
    entry = sessions.get(id)
    if entry:
        sessions.move_to_end(id)
    return entry


def make_session(body: bytes):
    import onnxruntime as ort

    options = ort.SessionOptions()
    options.intra_op_num_threads = THREADS
    options.add_session_config_entry("session.intra_op.allow_spinning", "0")
    options.inter_op_num_threads = 1
    session = ort.InferenceSession(body, options, providers=["CPUExecutionProvider"])
    inputs = session.get_inputs()
    outputs = session.get_outputs()
    if len(inputs) != 1 or len(outputs) != 1 or inputs[0].type != "tensor(float)":
        raise ValueError("Expected an ONNX model with one float32 input and one output")
    meta = {
        "inputNames": [inputs[0].name],
        "outputNames": [outputs[0].name],
        "inputShapes": [inputs[0].shape],
        "provider": session.get_providers()[0],
    }
    return session, meta


def check_body_size(request: Request, limit: int):
    try:
        length = int(request.headers.get("content-length", "0"))
    except ValueError:
        raise HTTPException(400, "Invalid Content-Length") from None
    if length > limit:
        raise HTTPException(413, "Inference request is too large")


@router.get("/api/native-infer/health")
async def native_health():
    return {"ok": find_spec("onnxruntime") is not None, "cached": len(sessions),
            "threads": THREADS, "provider": "CPUExecutionProvider"}


def store(id: str, entry):
    sessions[id] = entry
    if len(sessions) > MAX_SESSIONS:
        # Preserve the shipped sessions when arbitrary local models are used.
        victim = next(key for key in sessions if key not in BUNDLED)
        del sessions[victim]


def load_bundled(path: Path, expected_id: str):
    body = path.read_bytes()
    if hashlib.sha256(body).hexdigest() != expected_id:
        raise ValueError("Model manifest mismatch")
    return make_session(body)


@router.get("/api/native-infer/has")
async def native_has(id: str):
    entry = cached(id)
    path = BUNDLED.get(id)
    if not entry and path is not None and path.is_file():
        async with create_lock:
            entry = cached(id)
            if not entry:
                try:
                    entry = await run_in_threadpool(load_bundled, path, id)
                except (ImportError, ValueError, OSError):
                    pass  # The browser can load the shipped asset as a fallback.
                except Exception:
                    pass
                else:
                    store(id, entry)
    if entry:
        return {"has": True, "found": True, "id": id, **entry[1]}
    return {"has": False, "found": False}


@router.post("/api/native-infer/create")
async def native_create(request: Request, id: str = ""):
    entry = cached(id)
    if entry:
        return {"id": id, **entry[1]}

    check_body_size(request, MAX_MODEL_BYTES)
    try:
        body = await request.body()
    except ClientDisconnect:
        entry = cached(id)
        if entry:
            return {"id": id, **entry[1]}
        raise HTTPException(400, "Model upload disconnected") from None

    if not body:
        raise HTTPException(400, "Model body is empty")
    if len(body) > MAX_MODEL_BYTES:
        raise HTTPException(413, "Model upload is too large")

    digest = await run_in_threadpool(lambda: hashlib.sha256(body).hexdigest())
    if id and id != digest:
        raise HTTPException(400, "Model checksum does not match its cache ID")
    id = digest
    async with create_lock:
        entry = cached(id)
        if not entry:
            try:
                entry = await run_in_threadpool(make_session, body)
            except ImportError:
                raise HTTPException(503, "Native ONNX Runtime is unavailable") from None
            except Exception:
                raise HTTPException(400, "Could not load the ONNX model") from None
            store(id, entry)

    return {"id": id, **entry[1]}


@router.post("/api/native-infer/run")
async def native_run(request: Request, id: str, shape: str, input: str = ""):
    import numpy as np

    entry = cached(id)
    if not entry:
        raise HTTPException(404, "Model session is missing")
    session, meta = entry

    check_body_size(request, MAX_INPUT_BYTES)
    try:
        body = await request.body()
        if len(body) > MAX_INPUT_BYTES:
            raise HTTPException(413, "Inference input is too large")
        dims = tuple(int(part) for part in shape.split(","))
        feed_name = input or meta["inputNames"][0]
        if feed_name != meta["inputNames"][0]:
            raise ValueError("Unknown model input")
        array = np.frombuffer(body, dtype="<f4").reshape(dims)
    except (ClientDisconnect, ValueError):
        raise HTTPException(400, "Invalid or incomplete inference input") from None

    output_name = meta["outputNames"][0]
    try:
        (result,) = await run_in_threadpool(session.run, [output_name], {feed_name: array})
    except Exception:
        raise HTTPException(400, "Model could not process the input") from None
    result = np.ascontiguousarray(result, dtype="<f4")
    return Response(
        result.tobytes(),
        media_type="application/octet-stream",
        headers={
            "X-Output-Name": output_name,
            "X-Output-Dims": ",".join(map(str, result.shape)),
        },
    )


@router.get("/api/calibration")
@router.post("/api/calibration")
async def calibration():
    return {}
