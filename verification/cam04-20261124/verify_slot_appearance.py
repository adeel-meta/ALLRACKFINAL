"""Replay one visually checked CAM 04 rack position from the original MKV."""
import argparse
from dataclasses import asdict
import json
import math
from pathlib import Path
import subprocess
import sys

import numpy as np

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))

from backend.pipeline.all_rack_pipeline import (  # noqa: E402
    INPUT, SlotHistory, align_slot_evidence, probe, score,
)
from backend.pipeline.slot_appearance import (  # noqa: E402
    cam04_reference, observe_slot_changes, read_slot_appearance, verify_wrist_contact,
)


RATE = 3
WINDOWS = {'paired-replay': (3018, 3140), 'a20-control': (2710, 2725)}


def decode(source, start, end, crop):
    x, y, width, height = crop
    count = math.ceil((end - start) * RATE - 1e-6)
    video_filter = (f'fps={RATE}:start_time=0:round=up:eof_action=pass,'
                    f'crop={width}:{height}:{x}:{y}:exact=1')
    raw = subprocess.check_output(['ffmpeg', '-nostdin', '-v', 'error', '-threads', '2', *INPUT,
        '-ss', str(start), '-i', str(source), '-an', '-vf', video_filter, '-frames:v', str(count),
        '-threads', '1', '-pix_fmt', 'rgb24', '-f', 'rawvideo', '-'])
    frames = np.frombuffer(raw, np.uint8).reshape(-1, height, width, 3)
    if len(frames) != count:
        raise RuntimeError(f'Expected {count} samples at {start:.2f}s, decoded {len(frames)}.')
    return frames


def replay(source, start, end, reference):
    box, occupied, empty = reference['positions'][0]['patches'][0]
    x, y, right, bottom = box
    pixels = decode(source, start, end, (x, y, right - x, bottom - y))
    readings = [(start + i / RATE, read_slot_appearance(sample, occupied, empty,
                 max_error=19, min_margin=16)) for i, sample in enumerate(pixels)]
    changes = observe_slot_changes(readings, SlotHistory(), 1 / RATE)
    point = ((x + right) / 2, (y + bottom) / 2)
    motions, contacts = [], []
    for change in changes:
        contact = verify_wrist_contact(source, change, box, reference['approach'], (start, end), lambda: None)
        contacts.append(dict(change=asdict(change), contact=asdict(contact) if contact else None))
        if contact is None:
            continue
        # A track from one approach window provides local attribution only.
        # Give each window a separate identity and link the vacancy instead.
        motions.append(dict(kind=change.kind, t=change.changed_at, confirmedAt=change.confirmed_at,
            slot=0, point=point, item=None, crossing=True, trackId=len(contacts),
            evidence='slot-appearance-and-wrist'))
    flips = [(0, change.changed_at, change.kind) for change in changes]
    transitions = align_slot_evidence(motions, flips, [box])
    frames = []
    occupied_count = 0
    for t, observed in readings:
        if observed != 'unknown':
            occupied_count = int(observed == 'occupied')
        frames.append(dict(t=t, slotsOccupied=occupied_count, slotObservations=[observed]))
    tracks = {row['trackId']: dict(score=0) for row in motions}
    events = score(transitions, frames, tracks, grace=300)
    for event in events:
        event['slot'] = None  # The rack-wide numbering has not been verified.
        event['referenceBox'] = list(box)
        event['label'] = event['label'].replace('slot 1', 'calibrated rack position')
    states = [dict(t=t, state=observed) for i, (t, observed) in enumerate(readings)
              if i == 0 or readings[i-1][1] != observed]
    return dict(sourceWindow=[start, end], samples=len(frames), stateChanges=states,
                contacts=contacts, events=events, netPoints=sum(event['points'] for event in events))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('source', type=Path)
    args = parser.parse_args()
    source = args.source.resolve(strict=True)
    width, height, duration = probe(source)
    if (width, height) != (2560, 1440) or duration < WINDOWS['paired-replay'][1]:
        parser.error('Use the original 2560×1440 CAM 04 recording with the pickup lead-in.')
    reference = cam04_reference()
    print(json.dumps({name: replay(source, *window, reference)
                      for name, window in WINDOWS.items()}, indent=2, allow_nan=False))


if __name__ == '__main__':
    main()
