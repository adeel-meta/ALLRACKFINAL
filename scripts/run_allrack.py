"""Batch command for the canonical Lab and backend video analysis."""
import argparse
import csv
import json
from pathlib import Path
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT))
from backend.pipeline.all_rack_pipeline import Config, process_video
from backend.pipeline.session_identity import IdentitySession


def calibration(path):
    data = json.loads(Path(path).read_text())
    boxes = data.get('slotBoxes', data.get('boxes'))
    if boxes:
        references = data.get('emptyReferences')
        if isinstance(references, dict):
            def key(box):
                return ','.join(str(int(v)) if v == int(v) else str(v) for v in box)
            references = [references.get(key(box)) for box in boxes]
        return dict(slotBoxes=boxes, emptyReferences=references, zones=data.get('zones', {}))
    slots = data.get('slots', [])
    if len(slots)==32 and all('box' in slot for slot in slots):
        default_w, default_h = data.get('frame_size', [2560,1440])
        native = data.get('native', {})
        w,h = native.get('w',default_w),native.get('h',default_h)
        return dict(slotBoxes=[[v/(w if i%2==0 else h) for i,v in enumerate(slot['box'])] for slot in slots])
    print('Legacy rail calibration cannot identify physical slots. Projection diagnostics will be shown.',file=sys.stderr)
    return {}


def source_fps(video):
    from fractions import Fraction
    rate = subprocess.check_output(['ffprobe','-v','error','-select_streams','v:0','-show_entries',
        'stream=avg_frame_rate','-of','default=nw=1:nk=1',str(video)],text=True).strip()
    return float(Fraction(rate))


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('video', type=Path)
    parser.add_argument('--session-video', type=Path, action='append', default=[],
                        help='Additional recording in this session. Repeat for more sources, in analysis order.')
    parser.add_argument('--config',type=Path,help='JSON matching the Lab analysis configuration')
    rate = parser.add_mutually_exclusive_group()
    rate.add_argument('--sample-fps',type=float)
    rate.add_argument('--process-every',type=int)
    parser.add_argument('--slots',type=Path)
    parser.add_argument('--zones',type=Path,help='Lab calibration.json containing rack, mirror and machine polygons')
    parser.add_argument('--start-min',type=float)
    parser.add_argument('--end-min',type=float)
    parser.add_argument('--grace-seconds',type=int,choices=(30,300))
    parser.add_argument('--hold-seconds',type=float,choices=(10,),default=10)
    parser.add_argument('--carry-window',type=float,choices=(5,),default=5)
    parser.add_argument('--carry-hold-seconds',type=float,choices=(3,),default=3)
    parser.add_argument('--out-dir',type=Path,required=True)
    parser.add_argument('--render-dir',type=Path,help='Write annotated sampled JPEGs to this directory')
    args = parser.parse_args(argv)
    options = json.loads(args.config.read_text()) if args.config else {}
    if args.slots:
        options.update(calibration(args.slots))
    if args.zones:
        options['zones'] = json.loads(args.zones.read_text())
    if args.sample_fps is not None:
        options['sampleFps'] = args.sample_fps
    if args.process_every is not None and args.process_every <= 0:
        parser.error('--process-every must be positive')
    for key, value in [('start',args.start_min),('end',args.end_min)]:
        if value is not None:
            options[key] = value*60
    if args.grace_seconds is not None:
        options['graceSeconds'] = args.grace_seconds
    directories = []
    for i, source in enumerate([args.video, *args.session_video], 1):
        if not source.is_file():
            parser.error(f'Missing video file {source}')
        name = f'source-{i:02d}'
        destination = args.out_dir / name if args.session_video else args.out_dir
        render = args.render_dir / name if args.render_dir and args.session_video else args.render_dir
        if any((destination / file).exists() for file in ('events.json', 'per_frame.csv')):
            parser.error('Use a new output directory to preserve the earlier run.')
        directories.append((source, destination, render))

    session = IdentitySession()
    for source, destination, render in directories:
        if args.process_every is not None:
            rate = source_fps(source) / args.process_every
            options['sampleFps'] = min(5, max(.5, rate))
            print(f'Legacy process-every converted to {options["sampleFps"]:.4g} fps on the source clock.')
        result = analyze_source(source, Config(**options), destination, render, session)
    return result


def analyze_source(source, config, destination, render, session):
    destination.mkdir(parents=True, exist_ok=True)

    def progress(frame, done, total, skipped, elapsed, **_):
        if done % 30 == 0 or done == total:
            print(f'{done} sampled frames, t={frame["t"]/60:.2f} min, rack={frame.get("slotsOccupied","?")}, {elapsed:.1f}s elapsed',flush=True)

    result = process_video(source, config, clip_dir=destination/'clips', render_dir=render,
                           progress=progress, identity_session=session)
    with (destination/'events.json').open('x') as file:
        json.dump(result,file,allow_nan=False,separators=(',',':'))
    with (destination/'per_frame.csv').open('x',newline='') as file:
        writer=csv.writer(file)
        writer.writerow(['t','occupied_slots','rack_count','rack_detected','rack_counted','persons','carrying_ids','carrying_person_ids'])
        for frame in result['frames']:
            writer.writerow([frame['t'],frame.get('slotsOccupied'),frame.get('rackRaw'),frame.get('rackDetected'),
                             frame.get('rackCounted'),len(frame.get('persons',[])), ' '.join(map(str,frame.get('carryingIds',[]))),
                             ' '.join(result['trackIdentity'].get(i, 'pending') for i in frame.get('carryingIds', []))])
    print(f'Wrote {len(result["frames"])} samples and {len(result["events"])} events in {result["elapsedSeconds"]}s.')
    return result


if __name__=='__main__':
    main()
