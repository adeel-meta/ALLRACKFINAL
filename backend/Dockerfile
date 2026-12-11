FROM python:3.12-slim-bookworm

RUN apt-get update \
    && apt-get install -y --no-install-recommends ffmpeg libgl1 libglib2.0-0 \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /srv/all-rack/backend
COPY backend/requirements.txt .
RUN pip install --no-cache-dir --index-url https://download.pytorch.org/whl/cpu torch torchvision \
    && pip install --no-cache-dir -r requirements.txt
COPY backend/app.py backend/native_infer.py backend/video_pipeline_api.py backend/streaming_source.py backend/member_capture_api.py ./
COPY backend/pipeline ./pipeline
COPY yolov8n-pose.pt ../yolov8n-pose.pt
COPY identity/retained_botsort.py ../identity/retained_botsort.py
COPY scripts/run_allrack.py scripts/run_evaluation_job.py ../scripts/
ENV PYTHONPATH=/srv/all-rack
COPY model-manifest.json ../model-manifest.json
COPY backend/static/ ./static/

CMD ["python", "-m", "uvicorn", "app:app", "--host", "0.0.0.0", "--port", "8000"]
