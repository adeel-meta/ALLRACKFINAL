"""Compare two tracking traces on visually labelled detector observations."""
import argparse
from collections import defaultdict
import json
import math
from pathlib import Path


def evaluate(rows, labels):
    frames = {round(row['t'] * 3): row for row in rows}
    sequences = {}
    id_owners = defaultdict(set)
    switches = missing = 0
    for subject, anchors in labels.items():
        sequence = []
        for tick, x, y in anchors:
            frame = frames[tick]
            matches = []
            for detected in frame['raw']:
                l, t, r, b = detected['box']
                if math.dist((x, y), ((l + r) / 2, (t + b) / 2)) < 2:
                    matches.append(detected['box'])
            if len(matches) != 1:
                raise ValueError(f'Cannot locate labelled observation for {subject} at frame {tick}')
            assigned = [p['trackId'] for p in frame['people'] if p['box'] == matches[0]]
            if len(assigned) > 1:
                raise ValueError(f'Multiple tracks use one detection at frame {tick}')
            track = assigned[0] if assigned else None
            sequence.append(track)
            if track is None:
                missing += 1
            else:
                id_owners[track].add(subject)
        ids = [track for track in sequence if track is not None]
        switches += sum(old != new for old, new in zip(ids, ids[1:]))
        sequences[subject] = sequence
    return dict(switches=switches, missingAssignments=missing,
                sharedIds={i: sorted(subjects) for i, subjects in id_owners.items() if len(subjects) > 1},
                sequences=sequences)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('labels', type=Path)
    parser.add_argument('baseline', type=Path)
    parser.add_argument('candidate', type=Path)
    args = parser.parse_args()
    labels = json.loads(args.labels.read_text())['subjects']
    baseline, candidate = (json.loads(p.read_text()) for p in (args.baseline, args.candidate))
    assert baseline['sampleFps'] == candidate['sampleFps'] == 3
    assert baseline['samples'] == candidate['samples']
    assert [(f['t'], f['raw']) for f in baseline['frames']] == [(f['t'], f['raw']) for f in candidate['frames']], \
        'Detector inputs differ between traces'
    result = dict(samples=baseline['samples'], labelledObservations=sum(map(len, labels.values())))
    for name, run in [('baseline', baseline), ('candidate', candidate)]:
        result[name] = evaluate(run['frames'], labels)
        result[name]['elapsedSeconds'] = run['elapsedSeconds']
    print(json.dumps(result, indent=2))


if __name__ == '__main__':
    main()
