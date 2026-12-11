"""Private seekable HTTP view of the committed parts of an ongoing upload."""
from contextlib import contextmanager
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import re
from threading import Thread
import time
from uuid import uuid4

STALL_SECONDS = 180


@contextmanager
def serve_source(job):
    token = uuid4().hex

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *args):
            pass

        def do_GET(self):
            if self.path != '/' + token:
                self.send_error(404)
                return
            total = job.total_bytes
            match = re.fullmatch(r'bytes=(\d+)-(\d*)', self.headers.get('Range', ''))
            if self.headers.get('Range') and not match:
                self.send_error(416)
                return
            start = int(match.group(1)) if match else 0
            end = min(int(match.group(2)), total - 1) if match and match.group(2) else total - 1
            if start >= total or end < start:
                self.send_error(416)
                return
            self.send_response(206 if match else 200)
            self.send_header('Content-Length', str(end - start + 1))
            self.send_header('Accept-Ranges', 'bytes')
            if match:
                self.send_header('Content-Range', f'bytes {start}-{end}/{total}')
            self.end_headers()
            position = start
            try:
                # Buffered reads can cache zero-filled sparse gaps before the
                # corresponding upload range is committed.
                with (job.directory / 'source').open('rb', buffering=0) as file:
                    while position <= end:
                        with job.range_changed:
                            while True:
                                if job.cancelled.is_set() or job.upload_error:
                                    return
                                available_end = next((right for left, right in job.received_ranges
                                                      if left <= position < right), None)
                                if available_end is not None:
                                    break
                                if time.monotonic() - job.upload_activity > STALL_SECONDS:
                                    return
                                job.range_changed.wait(timeout=1)
                        file.seek(position)
                        data = file.read(min(64 * 1024, available_end - position, end - position + 1))
                        if not data:
                            return
                        self.wfile.write(data)
                        position += len(data)
            except (BrokenPipeError, ConnectionResetError, OSError):
                return

    server = ThreadingHTTPServer(('127.0.0.1', 0), Handler)
    server.daemon_threads = True
    thread = Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        yield f'http://127.0.0.1:{server.server_port}/{token}'
    finally:
        server.shutdown()
        server.server_close()
        thread.join()
