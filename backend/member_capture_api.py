"""Local guided portrait capture. This does not identify people in CAM 04 footage."""

from pathlib import Path
from threading import Lock

import cv2
import numpy as np
from fastapi import APIRouter, HTTPException, Request

MODEL = Path(__file__).resolve().parents[1] / 'models' / 'face_detection_yunet_2023mar.onnx'
router = APIRouter(prefix='/api/member-capture')
_detector = None
_lock = Lock()
MAX_JPEG_BYTES = 1_000_000


def assess_portrait(jpeg: bytes, pose: str) -> dict:
    if pose not in ('front', 'right', 'left'):
        raise ValueError('Unknown portrait pose.')
    image = cv2.imdecode(np.frombuffer(jpeg, dtype=np.uint8), cv2.IMREAD_COLOR)
    if image is None:
        raise ValueError('Invalid camera image.')
    height, width = image.shape[:2]
    if width < 320 or height < 240 or width > 1920 or height > 1080:
        raise ValueError('Camera frame size is unsupported.')
    global _detector
    with _lock:
        if _detector is None:
            if not MODEL.is_file():
                raise RuntimeError('Local face quality model is unavailable.')
            _detector = cv2.FaceDetectorYN_create(str(MODEL), '', (width, height), 0.65, 0.3, 500)
        _detector.setInputSize((width, height))
        _, faces = _detector.detect(image)
    result = dict(ok=False, message='', face=None, yawRatio=None)
    if faces is None or len(faces) == 0:
        result['message'] = 'Move closer and face the camera; no clear face found.'
        return result
    if len(faces) != 1:
        result['message'] = 'Only one person should be in the frame.'
        return result
    face = faces[0]
    x, y, w, h = (float(v) for v in face[:4])
    result['face'] = dict(x=x, y=y, w=w, h=h, width=width, height=height)
    if w < 90 or h < 105 or x < 8 or y < 8 or x+w > width-8 or y+h > height-8:
        result['message'] = 'Move closer and keep your entire face inside the frame.'
        return result
    crop = image[max(0, int(y)):min(height, int(y+h)), max(0, int(x)):min(width, int(x+w))]
    gray = cv2.cvtColor(crop, cv2.COLOR_BGR2GRAY)
    brightness = float(gray.mean())
    sharpness = float(cv2.Laplacian(gray, cv2.CV_64F).var())
    if brightness < 55 or brightness > 205:
        result['message'] = 'Improve the lighting; avoid a dark face or bright glare.'
        return result
    if sharpness < 45:
        result['message'] = 'Hold still; the face is too blurry.'
        return result
    eyes = sorted((float(face[4]), float(face[6])))
    eye_span = eyes[1] - eyes[0]
    if eye_span < 14:
        result['message'] = 'Keep both eyes visible and move closer.'
        return result
    yaw = (float(face[8]) - eyes[0]) / eye_span
    result['yawRatio'] = round(yaw, 3)
    valid = (.40 <= yaw <= .60) if pose == 'front' else yaw < .38 if pose == 'right' else yaw > .62
    if not valid:
        result['message'] = {
            'front': 'Look directly at the camera.',
            'right': 'Turn your face gently toward your right shoulder.',
            'left': 'Turn your face gently toward your left shoulder.',
        }[pose]
        return result
    result['ok'] = True
    result['message'] = 'Good frame. Hold still for automatic capture.'
    return result


@router.post('/check')
async def check(request: Request, pose: str):
    if request.headers.get('content-type', '').split(';')[0] != 'image/jpeg':
        raise HTTPException(415, 'Send a JPEG camera frame.')
    parts = []
    size = 0
    async for chunk in request.stream():
        size += len(chunk)
        if size > MAX_JPEG_BYTES:
            raise HTTPException(413, 'Camera frame is too large.')
        parts.append(chunk)
    try:
        return assess_portrait(b''.join(parts), pose)
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc
