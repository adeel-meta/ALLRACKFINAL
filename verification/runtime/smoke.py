"""Opt-in local HTTP/restart smoke test. Uses real models and a disposable PostgreSQL DB.
Run with the project's Python environment; requires Bun, FFmpeg, and test-clips/test.webm.
"""
import os, sys, json, time, tempfile, subprocess, pathlib, urllib.request, urllib.error, http.cookiejar, uuid
from urllib.parse import urlparse
database = os.environ.get('TEST_DATABASE_URL', '')
if not urlparse(database).path.endswith('_test'):
    raise SystemExit('Set TEST_DATABASE_URL to a disposable PostgreSQL database ending in _test.')
root = pathlib.Path(__file__).resolve().parents[2]
stage = pathlib.Path(tempfile.mkdtemp(prefix='allrack-http-smoke.'))
(stage / 'path').write_text(str(stage))
print('Diagnostic files: ' + str(stage), flush=True)
env = os.environ.copy()
env.update(PYTHONPATH=str(root), ALLRACK_JOB_DIR=str(stage / 'jobs'), CONSOLE_DATA_DIR=str(stage / 'console'), DATABASE_URL=database, CONSOLE_PORT='18330', CONSOLE_HOST='127.0.0.1', BACKEND_INTERNAL_URL='http://127.0.0.1:18331', ALLRACK_OPERATOR_EMAIL='smoke@example.test', ALLRACK_OPERATOR_PASSWORD='isolated-smoke-password')
processes = []

def spawn(args, name):
    p = subprocess.Popen(args, cwd=root, env=env, stdout=open(stage / (name + '.log'), 'a'), stderr=subprocess.STDOUT)
    processes.append(p)
    return p

def wait(call, seconds=40):
    until = time.monotonic() + seconds
    while time.monotonic() < until:
        try:
            value = call()
            if value:
                return value
        except (urllib.error.URLError, ConnectionError):
            pass
        time.sleep(0.25)
    raise RuntimeError('Timed out')

def request(path, body=None, method=None, opener=None, headers=None, port=18330):
    data = json.dumps(body).encode() if isinstance(body, dict) else body
    req = urllib.request.Request(f'http://127.0.0.1:{port}' + path, data=data, method=method, headers=headers or {'Content-Type': 'application/json'})
    try:
        with (opener.open if opener else urllib.request.urlopen)(req, timeout=20) as r:
            return (r.status, r.read())
    except urllib.error.HTTPError as e:
        return (e.code, e.read())

def logged_in():
    op = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()))
    assert request('/operator/session', {'email': 'smoke@example.test', 'password': 'isolated-smoke-password'}, opener=op)[0] == 200
    return op

def stop(p):
    p.terminate()
    p.wait(timeout=20)
try:
    backend = spawn([sys.executable, '-m', 'uvicorn', 'native_app:app', '--app-dir', 'backend', '--host', '127.0.0.1', '--port', '18331'], 'backend')
    wait(lambda: request('/api/video-analysis/health', port=18331)[0] == 200)
    frontend = spawn(['bun', 'console-build/server-local.ts'], 'frontend')
    wait(lambda: request('/operator/session')[0] == 200)
    for path in ['/api/video-analysis/health', '/api/video-analysis/active-job', '/api/native-infer/health', '/clips/EV-1.mp4', '/member-photos/health', '/actions']:
        assert request(path)[0] == 401, path
    op = logged_in()
    assert request('/api/video-analysis/health', opener=op)[0] == 200
    source = stage / 'source.webm'
    subprocess.run(['ffmpeg', '-v', 'error', '-y', '-i', str(root / 'test-clips/test.webm'), '-t', '4', '-c', 'copy', str(source)], check=True)
    data = source.read_bytes()
    half = len(data) // 2
    runkey = str(uuid.uuid4())
    status, body = request('/api/video-analysis/jobs', {'uploadFirst': True, 'sampleFps': 5, 'evidence': True, 'background': {'runKey': runkey, 'videoName': 'smoke.webm'}}, opener=op)
    assert status == 201, (status, body)
    receipt = json.loads(body)
    job = receipt['id']
    path = '/api/video-analysis/jobs/' + job
    assert receipt['backgroundEvents']
    status, body = request(path + '/stream-source', data[:half], method='PUT', opener=op, headers={'Content-Range': f'bytes 0-{half - 1}/{len(data)}'})
    assert status == 202, (status, body)
    time.sleep(1)
    state = json.loads(request(path, opener=op)[1])
    assert state['status'] == 'uploading' and (not state['progress']), state
    status, body = request(path + '/stream-source', data[half:], method='PUT', opener=op, headers={'Content-Range': f'bytes {half}-{len(data) - 1}/{len(data)}'})
    assert status == 202, (status, body)
    stop(frontend)
    frontend = spawn(['bun', 'console-build/server-local.ts'], 'frontend')
    wait(lambda: request('/operator/session')[0] == 200)
    op = logged_in()

    def saved():
        state = json.loads(request(path, opener=op)[1])
        if state.get('status') == 'failed':
            raise RuntimeError(state)
        save = state.get('backgroundSave', {})
        if save.get('error'):
            raise RuntimeError(save)
        return state if state.get('status') == 'done' and save.get('status') == 'saved' else None
    state = wait(saved, 100)
    summary = json.loads(request(path + '/result?view=summary', opener=op)[1])
    assert summary['frames'] == [] and summary['sampleCount'] > 0
    run_id = state['backgroundSave']['runId']
    stop(frontend)
    stop(backend)
    backend = spawn([sys.executable, '-m', 'uvicorn', 'native_app:app', '--app-dir', 'backend', '--host', '127.0.0.1', '--port', '18331'], 'backend')
    wait(lambda: request('/api/video-analysis/health', port=18331)[0] == 200)
    frontend = spawn(['bun', 'console-build/server-local.ts'], 'frontend')
    wait(lambda: request('/operator/session')[0] == 200)
    op = logged_in()
    restored = json.loads(request(path, opener=op)[1])
    assert restored['status'] == 'done' and restored['backgroundSave']['runId'] == run_id
    assert json.loads(request(path + '/result?view=summary', opener=op)[1]) == summary
    assert request(path + '/retry-save', method='POST', opener=op)[0] == 202
    assert wait(saved, 20)['backgroundSave']['runId'] == run_id
    for _ in range(10):
        assert request('/operator/session', {'email': 'wrong@example.test', 'password': 'wrong'})[0] == 401
    assert request('/operator/session', {'email': 'wrong@example.test', 'password': 'wrong'})[0] == 429
    outcome = {'authProtectedRoutes': 6, 'uploadBarrier': True, 'supervisorRestartDuringInference': True, 'reportAfterBothServicesRestart': True, 'retrySaveSameRun': True, 'runId': run_id, 'samples': summary['sampleCount'], 'events': len(summary['events']), 'rateLimit': True, 'stage': str(stage)}
    (stage / 'result.json').write_text(json.dumps(outcome, indent=2))
    print(json.dumps(outcome), flush=True)
finally:
    for p in processes:
        if p.poll() is None:
            p.terminate()
            try:
                p.wait(timeout=15)
            except subprocess.TimeoutExpired:
                p.kill()
                p.wait()
