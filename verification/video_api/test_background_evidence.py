"""Event videos can be produced from closed source segments before upload completion."""
from pathlib import Path
import shutil
import subprocess
from tempfile import TemporaryDirectory
from threading import Event
from unittest import TestCase, skipUnless

from backend.pipeline.live_evidence import LiveEvidence


@skipUnless(shutil.which('ffmpeg'), 'FFmpeg is required')
class BackgroundEvidenceTests(TestCase):
    def test_event_is_published_once_its_postroll_segment_is_closed(self):
        with TemporaryDirectory() as directory:
            clips = Path(directory) / 'clips'
            published = Event()
            results = []

            def publish(event):
                results.append(event)
                published.set()

            recorder = LiveEvidence(clips, 0, 9, publish, lambda: None)
            try:
                subprocess.run(['ffmpeg', '-nostdin', '-v', 'error', '-f', 'lavfi', '-i',
                                'testsrc2=size=160x120:rate=15', *recorder.encoder_arguments()], check=True)
                index = recorder.index.read_text()
                recorder.index.write_text(''.join(index.splitlines(keepends=True)[:2]))
                proposal = dict(kind='TAKE', t=2, liveKey='a'*24)
                recorder.offer(proposal, 0, 7)
                recorder.advance(4)
                self.assertEqual(list(clips.iterdir()), [])

                recorder.index.write_text(index)
                recorder.advance(8)
                self.assertTrue(published.wait(5), 'No video became available after closing the evidence window')
                self.assertGreaterEqual(results[0]['windows'][0]['end'], 7)
                self.assertEqual((clips / results[0]['clip']).read_bytes()[4:8], b'ftyp')

                recorder.offer(proposal, 0, 7)
                recorder.advance(9, finished=True)
            finally:
                recorder.close(drain=True)
            self.assertEqual(len(results), 1)
