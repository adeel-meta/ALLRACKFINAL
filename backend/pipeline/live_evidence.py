"""Build playable event excerpts from completed segments while inference continues."""
from concurrent.futures import ThreadPoolExecutor
import csv
import logging
import math
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory


class LiveEvidence:
    def __init__(self, clips, start, stop, publish, check_cancel, *, source=None):
        self.source = source
        self.clips = Path(clips)
        self.clips.mkdir(parents=True, exist_ok=True)
        self.pool = ThreadPoolExecutor(max_workers=1, thread_name_prefix='rack-clips')
        self.workspace = TemporaryDirectory(prefix='live-evidence-', dir=self.clips.parent)
        self.directory = Path(self.workspace.name)
        self.index = self.directory / 'segments.csv'
        self.start, self.stop = start, stop
        self.publish, self.check_cancel = publish, check_cancel
        self.pending, self.submitted = {}, {}

    def encoder_arguments(self):
        if self.source is not None:
            return []
        # A second output of the same FFmpeg decoder avoids seeking through
        # the partial upload to produce event clips. Two-second segments are
        # independently decodable and indexed only after they close.
        return ['-map', '0:v:0', '-an', '-t', str(self.stop-self.start),
                '-vf', 'fps=15,pad=ceil(iw/2)*2:ceil(ih/2)*2',
                '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '24', '-threads', '1',
                '-pix_fmt', 'yuv420p', '-force_key_frames', 'expr:gte(t,n_forced*2)',
                '-f', 'segment', '-segment_time', '2', '-reset_timestamps', '1',
                '-segment_list_type', 'csv', '-segment_list', str(self.index),
                str(self.directory/'segment-%06d.mp4')]

    def offer(self, event, start, end, verify=None):
        key = event['liveKey']
        if key not in self.pending and key not in self.submitted:
            self.pending[key] = (event, max(start, self.start), min(end, self.stop), verify)

    def _segments(self):
        if not self.index.exists():
            return []
        with self.index.open(newline='') as index:
            result = []
            for row in csv.reader(index):
                if len(row) != 3:
                    continue
                name, begin, end = row
                try:
                    result.append((name, self.start + float(begin), self.start + float(end)))
                except ValueError:
                    # FFmpeg can be appending the final line during this read.
                    continue
            return result

    def advance(self, t, *, finished=False):
        if self.source is not None:
            for key, (event, start, end, verify) in list(self.pending.items()):
                if end > t + .1 and not finished:
                    continue
                # Match the enclosing two-second evidence windows of streaming mode.
                first = max(self.start, self.start + math.floor((start-self.start)/2)*2)
                last = min(self.stop, self.start + math.ceil((end-self.start)/2)*2)
                del self.pending[key]
                self.submitted[key] = (self.pool.submit(self._publish_source, event, first, last, verify), first)
            return
        segments = self._segments()
        if not segments:
            return
        latest = segments[-1][2]
        for key, (event, start, end, verify) in list(self.pending.items()):
            if end > latest + .1 and not finished:
                continue
            coverage = [row for row in segments if row[2] > start and row[1] < end]
            if not coverage or coverage[0][1] > start + .1:
                continue
            if any(not (self.directory/name).exists() for name, _, _ in coverage):
                continue
            del self.pending[key]
            self.submitted[key] = (self.pool.submit(self._publish, event, coverage, verify), coverage[0][1])

        # Hold enough for the largest rack hold (60 seconds) and pose lookback.
        # Keep reserved segments while a worker still needs them.
        protected = [start for future, start in self.submitted.values() if not future.done()]
        protected += [start for _, start, _, _ in self.pending.values()]
        cutoff = min([t-90, *protected])
        for name, _, end in segments:
            if end >= cutoff:
                break
            (self.directory/name).unlink(missing_ok=True)

    def _publish(self, event, segments, verify):
        key = event['liveKey']
        listing = self.directory / f'{key}.txt'
        candidate = self.directory / f'{key}.mp4'
        delivery = self.directory / f'{key}-share.mp4'
        try:
            self.check_cancel()
            listing.write_text(''.join(f"file '{name}'\n" for name, _, _ in segments))
            subprocess.run(['ffmpeg', '-nostdin', '-v', 'error', '-f', 'concat', '-safe', '1',
                            '-i', str(listing), '-map', '0:v:0', '-c:v', 'copy', '-movflags', '+faststart',
                            str(candidate)], check=True, timeout=30, capture_output=True)
            start, end = segments[0][1], min(self.stop, segments[-1][2])
            self._deliver(event, candidate, delivery, start, end, verify)
        except InterruptedError:
            pass
        except Exception:
            # Full-file evidence is still attempted after the report is computed.
            logging.exception('Unable to prepare live rack evidence for %s', key)
        finally:
            listing.unlink(missing_ok=True)
            candidate.unlink(missing_ok=True)
            delivery.unlink(missing_ok=True)


    def _deliver(self, event, candidate, delivery, start, end, verify):
        key = event['liveKey']
        event = verify(event, candidate, start, end) if verify else event
        if event is None:
            return
        self.check_cancel()
        # Keep the original dimensions for wrist verification, then make
        # the early attachment small enough to play on the remote console.
        subprocess.run(['ffmpeg', '-nostdin', '-v', 'error', '-filter_threads', '1', '-i', str(candidate),
                        '-an', '-vf', "scale=w='min(960,iw)':h=-2,setsar=1", '-c:v', 'libx264',
                        '-preset', 'veryfast', '-crf', '23', '-threads', '2', '-pix_fmt', 'yuv420p',
                        '-movflags', '+faststart', str(delivery)], check=True, timeout=90, capture_output=True)
        self.check_cancel()
        name = f'live-{key}.mp4'
        delivery.replace(self.clips/name)
        self.publish(dict(event, clip=name, windows=[dict(start=start, end=end)]))

    def _publish_source(self, event, start, end, verify):
        key = event['liveKey']
        candidate = self.directory/f'{key}.mp4'
        delivery = self.directory/f'{key}-share.mp4'
        try:
            self.check_cancel()
            subprocess.run(['ffmpeg', '-nostdin', '-v', 'error', '-filter_threads', '1',
                            '-threads', '2', '-protocol_whitelist', 'file', '-ss', str(start),
                            '-i', str(self.source), '-t', str(end-start), '-an',
                            '-vf', 'fps=15,pad=ceil(iw/2)*2:ceil(ih/2)*2', '-c:v', 'libx264',
                            '-preset', 'ultrafast', '-crf', '24', '-threads', '1', '-pix_fmt', 'yuv420p',
                            str(candidate)], check=True, timeout=90, capture_output=True)
            self._deliver(event, candidate, delivery, start, end, verify)
        except InterruptedError:
            pass
        except Exception:
            logging.exception('Unable to prepare live rack evidence for %s', key)
        finally:
            candidate.unlink(missing_ok=True)
            delivery.unlink(missing_ok=True)

    def close(self, *, drain):
        self.pool.shutdown(wait=True, cancel_futures=not drain)
        self.workspace.cleanup()
