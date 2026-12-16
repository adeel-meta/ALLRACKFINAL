"""Render a downloadable MP4 from retained analysis observations."""
import json
from pathlib import Path
from selectors import DefaultSelector, EVENT_READ
import subprocess
from tempfile import TemporaryFile
import time


# Console TRACK_COLORS in ASS blue-green-red order.
PALETTE = ('F5835B', '78A60D', '00A3F5', '4D48E5', '94950E',
           '7C49C2', 'D65C7C', '1E7BE0', 'A56D4A', '1E6D8A')


def overlay_row(frame):
    keys = ('t', 'reused', 'equipment', 'displayEquipment', 'persons', 'previewPeople',
            'slotObservations', 'slotStates', 'slotPending')
    return {key: frame[key] for key in keys if key in frame}


def recorded_rows(path):
    with path.open() as saved:
        yield from (json.loads(line) for line in saved)


def clock(value):
    ticks = max(0, round(value * 100))
    return f'{ticks // 360000}:{ticks // 6000 % 60:02}:{ticks // 100 % 60:02}.{ticks % 100:02}'


def mark_file(destination, report, frames, config, options, check_cancel):
    width, height, duration = report['width'], report['height'], report['duration']
    end = min(config.end or duration, duration)
    with destination.open('w', encoding='utf8') as marks:
        marks.write(f'''[Script Info]
ScriptType: v4.00+
PlayResX: {width}
PlayResY: {height}
WrapStyle: 2
ScaledBorderAndShadow: yes
[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Mark,DejaVu Sans,{max(10, round(width / 72))},&H00FFFFFF,&H00000000,&H00101820,&H00000000,-1,0,0,0,100,100,0,0,1,2,0,7,0,0,0,1
[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
''')

        def add(layer, start, stop, text):
            start, stop = clock(start), clock(stop)
            if text and start != stop:
                marks.write(f'Dialogue: {layer},{start},{stop},Mark,,0,0,0,,{text}\n')

        def label(text, x, y, color='FFFFFF'):
            safe = str(text).translate(str.maketrans({c: ' ' for c in '{}\\\r\n'}))
            return rf'{{\an7\pos({round(x)},{round(y)})\1c&H{color}&}}{safe}'

        def outline(points, color):
            if len(points) < 3:
                return ''
            positions = [f'{round(x)} {round(y)}' for x, y in points]
            path = positions[0] + ' l ' + ' '.join(positions[1:] + positions[:1])
            return rf'{{\an7\pos(0,0)\p1\1a&HFF&\3c&H{color}&\bord2}}m {path}{{\p0}}'

        def box(coords, color):
            x, y, right, bottom = coords
            return outline([(x, y), (right, y), (right, bottom), (x, bottom)], color)

        if options['showZones']:
            zones = [(config.zones.get(key, []), title, color) for key, title, color in (
                ('rackMain', 'RACK MAIN', '00A3F5'), ('rackCenter', 'RACK CENTRE', '00A3F5'),
                ('mirror', 'MIRROR EXCLUDED', '4D48E5'))]
            zones.extend((zone['points'], zone.get('name', 'MACHINE'), 'FAA378') for zone in config.zones.get('machines', []))
            for points, title, color in zones:
                scaled = [(x * width / 2560, y * height / 1440) for x, y in points]
                if len(scaled) >= 3:
                    add(0, config.start, end, outline(scaled, color))
                    add(1, config.start, end, label(title, scaled[0][0] + 8, scaled[0][1], color))

        identities = report.get('trackIdentity', {})
        slots = report.get('physicalSlots') or []
        it = iter(frames)
        frame = next(it, None)
        while frame is not None:
            check_cancel()
            following = next(it, None)
            at = frame['t']
            until = min(end, following['t'] if following else end, at + 1 / config.sampleFps + .03)
            if until > at:
                add(3, at, until, label(f'Observed {at:.2f}s' if not frame.get('reused')
                                       else f'Fast scan reused at {at:.2f}s', 14, 14))
                if options['showZones']:
                    for i, coords in enumerate(slots):
                        x, y, right, bottom = coords
                        observations = frame.get('slotObservations') or []
                        states = frame.get('slotStates') or []
                        if i >= len(states):
                            break
                        color = 'B8A394' if i < len(observations) and observations[i] == 'unknown' else (
                            'C57934' if states[i] else '4444EF')
                        add(0, at, until, box((x * width, y * height, right * width, bottom * height), color))
                if options['showBoxes'] and not frame.get('reused'):
                    equipment = frame.get('displayEquipment') if options['steadyBoxes'] else None
                    if equipment is None:
                        equipment = ({'det': det} for det in frame.get('equipment', []))
                    for item in equipment:
                        det = item['det']
                        coords = tuple(det[k] for k in ('x0', 'y0', 'x1', 'y1'))
                        color = 'B8A394' if item.get('stale') else '9CF0B6'
                        add(1, at, until, box(coords, color))
                        text = f'Last seen {clock(item["observedAt"])}' if item.get('stale') else f'{det["cls"]} {det["conf"]:.0%}'
                        add(2, at, until, label(text, coords[0],
                                                max(0, coords[1] - height / 48), color))
                    for person in frame.get('previewPeople', frame.get('persons', [])):
                        coords = person.get('box') or tuple(person[k] for k in ('x0', 'y0', 'x1', 'y1'))
                        track = person.get('trackId')
                        identity = identities.get(str(track)) or identities.get(track) or person.get('identity')
                        color, title = '64A0F0', 'Person'
                        if identity:
                            color = PALETTE[(int(identity[1:]) - 1) % len(PALETTE)]
                            title = f'{identity} · T{track}'
                        elif track is not None and 'identity' in person:
                            title = f'Pending · T{track}'
                        elif track is not None:
                            color, title = PALETTE[(track - 1) % len(PALETTE)], f'Track {track}'
                        if person.get('carrying'):
                            title += ' · CARRYING'
                        add(1, at, until, box(coords, color))
                        add(2, at, until, label(title, coords[0], max(0, coords[1] - height / 48), color))
            frame = following

        banners = {}
        for event in report.get('events', []):
            name = event['kind']
            if event.get('identity'):
                name += f" · {event['identity']}"
            if event.get('slot') is not None:
                name += f' · slot {event["slot"] + 1}'
            banners.setdefault(event['t'], []).append(name)
        times = sorted(banners)
        for i, at in enumerate(times):
            until = min(end, at + 2.2, times[i + 1] if i + 1 < len(times) else end)
            if until > at:
                add(4, at, until, label('    '.join(banners[at][:4]), 14, height / 18, '85D6FF'))


def encode(directory, config, options, progress, check_cancel):
    from backend.pipeline.all_rack_pipeline import INPUT, _shutdown_subprocess

    directory = Path(directory)
    native = directory / 'marked-frames.jsonl'
    dense = native.is_file() and native.stat().st_size > 0
    result = 'result-summary.json' if dense else 'result.json'
    report = json.loads((directory / result).read_text())
    frames = recorded_rows(native) if dense else iter(report['frames'])
    candidate, marks = directory / '.marked-partial.mp4', directory / '.marked.ass'
    duration = report['duration']
    # Preserve source timing. Cap output dimensions and encoder threads to keep
    # a full CCTV export practical on the same machine as the analysis service.
    command = ['ffmpeg', '-nostdin', '-hide_banner', '-loglevel', 'error', '-y', '-threads', '2',
               '-filter_threads', '1', *INPUT, '-i', 'source', '-map', '0:v:0', '-map', '0:a:0?',
               '-vf', "ass=.marked.ass,scale=w='min(1280,iw)':h=-2,pad=ceil(iw/2)*2:ceil(ih/2)*2,setsar=1",
               '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '24', '-pix_fmt', 'yuv420p', '-threads', '2',
               '-c:a', 'aac', '-movflags', '+faststart', '-progress', 'pipe:1', '-nostats', candidate.name]
    try:
        mark_file(marks, report, frames, config, options, check_cancel)
        check_cancel()
        deadline = time.monotonic() + max(600, duration * 6)
        with TemporaryFile() as errors, DefaultSelector() as selector:
            process = subprocess.Popen(command, cwd=directory, stdout=subprocess.PIPE, stderr=errors)
            try:
                selector.register(process.stdout, EVENT_READ)
                pending = b''
                while process.poll() is None:
                    check_cancel()
                    if time.monotonic() >= deadline:
                        raise RuntimeError('Marked video encoding timed out.')
                    if selector.select(timeout=.25):
                        chunk = process.stdout.read1(8192)
                        if not chunk:
                            selector.unregister(process.stdout)
                            continue
                        lines = (pending + chunk).split(b'\n')
                        pending = lines.pop()
                        for line in lines:
                            if line.startswith(b'out_time_us='):
                                value = line.split(b'=', 1)[1]
                                if value.isdigit():
                                    progress(min(99, int(int(value) / (duration * 10000))))
                if process.returncode:
                    errors.seek(0)
                    raise RuntimeError(errors.read(2000).decode(errors='replace').strip() or 'FFmpeg could not encode the marked video.')
            finally:
                _shutdown_subprocess(process, close_stdout=True)
        check_cancel()
        if not candidate.is_file() or candidate.stat().st_size < 100:
            raise RuntimeError('The marked video is empty.')
        candidate.replace(directory / 'marked-video.mp4')
    finally:
        candidate.unlink(missing_ok=True)
        marks.unlink(missing_ok=True)
