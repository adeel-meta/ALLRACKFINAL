"""Replay labelled CAM 04 actions without treating unlabelled time as a negative.

Example:
  PYTHONPATH=. .venv-native/bin/python verification/cam04-20261124/benchmark.py \
    --source /path/to/CAM04-20261124-last30min-0952-1022.mp4 --start 0 --end 110
"""
import argparse
import json
from pathlib import Path

from backend.pipeline.all_rack_pipeline import Config, process_video


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--source', required=True, type=Path)
    parser.add_argument('--start', type=float, default=0)
    parser.add_argument('--end', type=float, default=110)
    parser.add_argument('--fps', type=float, default=.5)
    parser.add_argument('--person-detail', action='store_true')
    parser.add_argument('--recovery', action='store_true')
    parser.add_argument('--output', type=Path)
    args = parser.parse_args()
    labels = json.loads((Path(__file__).parent/'annotations.json').read_text())
    result = process_video(args.source, Config(start=args.start, end=args.end,
        sampleFps=args.fps, personDetail=args.person_detail,
        personRecovery=args.recovery or args.person_detail, evidence=False))
    observations = []
    for label in labels['events']:
        low, high = label['reviewWindow']
        if high < args.start or low >= args.end:
            continue
        matches = [event for event in result['events'] if
            (event['kind'] == label['kind'] or event.get('suggestedKind') == label['kind']) and
            low <= event['t'] <= high]
        observations.append(dict(expectedKind=label['kind'], expectedTime=label['timeSeconds'],
            found=bool(matches), observations=[dict(t=e['t'], kind=e['kind'],
                suggestedKind=e.get('suggestedKind'), trackId=e['trackId'], points=e['points'])
                for e in matches]))
    report = dict(source=args.source.name, start=args.start, end=args.end, fps=args.fps,
        personDetail=args.person_detail, personRecovery=args.recovery or args.person_detail,
        elapsedSeconds=result['elapsedSeconds'], samples=len(result['frames']),
        diagnostics=result['diagnostics'], labelledEvents=observations,
        reportedEvents=[dict(t=e['t'], kind=e['kind'], suggestedKind=e.get('suggestedKind'),
            trackId=e['trackId'], points=e['points']) for e in result['events']],
        note='Unlabelled portions of the video are not certified negative controls.')
    output = json.dumps(report, indent=2)
    if args.output:
        args.output.parent.mkdir(parents=True, exist_ok=True)
        args.output.write_text(output+'\n')
    print(output)


if __name__ == '__main__':
    main()
