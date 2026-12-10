"""Trace person detection and association on a camera-only video at 3 fps.

This uses the Evaluation person path with Person detail and Fast scan off.
Decode from the start so the tracker has the same history as a full run.
The JSON contains bounding boxes and match scores, with no embeddings.
"""
import argparse
import importlib.util
import json
from pathlib import Path
import subprocess
import time

import numpy as np

from backend.pipeline.all_rack_pipeline import Config, VideoAnalysis, prepare, probe
from ultralytics.trackers.utils.matching import iou_distance


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('source', type=Path)
    parser.add_argument('--trace-from', type=float, default=0)
    parser.add_argument('--until', type=float, required=True)
    parser.add_argument('--output', type=Path, required=True)
    parser.add_argument('--tracker-source', type=Path, help='Use a saved tracker implementation for before/after replays')
    args = parser.parse_args()
    width, height, duration = probe(args.source)
    count = min(round(args.until * 3), int(duration * 3))
    state = VideoAnalysis(Config(sampleFps=3), width, height)
    if args.tracker_source:
        spec = importlib.util.spec_from_file_location('comparison_tracker', args.tracker_source)
        if spec is None or spec.loader is None:
            raise ValueError('Tracker comparison source must be a Python file')
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        state.tracker = module.RetainedBoTSORT(state.tracker.args, 3)
    tracker = state.tracker
    original_distances = tracker.get_dists
    steps = []
    track_diagnostics = False

    def distances(tracks, detections):
        values = original_distances(tracks, detections)
        if track_diagnostics and tracks and detections:
            ious = 1 - iou_distance(tracks, detections)
            for row, track in enumerate(tracks):
                gallery = tracker.identity_gallery.get(track.track_id, ())
                for index, detection in enumerate(detections):
                    feature = detection.curr_feat
                    similarity = max((float(np.dot(feature, old)) for _, old in gallery), default=None) \
                        if feature is not None else None
                    steps.append(dict(track=int(track.track_id), active=bool(track.is_activated),
                                      state=int(track.state), detection=int(detection.idx),
                                      iou=round(float(ious[row, index]), 4),
                                      cosine=round(similarity, 4) if similarity is not None else None,
                                      cost=round(float(values[row, index]), 4)))
        return values

    tracker.get_dists = distances
    cmd = ['ffmpeg', '-nostdin', '-v', 'error', '-threads', '2', '-i', str(args.source),
           '-vf', 'fps=3:start_time=0:round=up:eof_action=pass', '-frames:v', str(count),
           '-threads', '1', '-pix_fmt', 'rgb24', '-f', 'rawvideo', '-']
    rows = []
    started = time.monotonic()
    with subprocess.Popen(cmd, stdout=subprocess.PIPE) as decoder:
        for index in range(count):
            data = decoder.stdout.read(width * height * 3)
            if len(data) != width * height * 3:
                raise RuntimeError(f'Missing source frame at sample {index}')
            frame = np.frombuffer(data, np.uint8).reshape(height, width, 3)
            t = index / 3
            track_diagnostics = t >= args.trace_from
            raw = state.person_detections(frame, prepare(frame), t)
            steps.clear()
            people = state.people(frame, raw, t)
            if track_diagnostics:
                rows.append(dict(t=t, raw=[dict(box=box, score=score) for box, _, score in raw],
                                 people=people, associations=list(steps)))
        if decoder.wait() != 0:
            raise RuntimeError('Video decode failed')
    result = dict(source=str(args.source), trackerSource=str(args.tracker_source) if args.tracker_source else None,
                  width=width, height=height, sampleFps=3,
                  elapsedSeconds=round(time.monotonic()-started, 3), samples=count, frames=rows)
    args.output.write_text(json.dumps(result, separators=(',', ':'))+'\n')
    print(f'{count} samples, {len(rows)} traced frames, {result["elapsedSeconds"]}s')


if __name__ == '__main__':
    main()
