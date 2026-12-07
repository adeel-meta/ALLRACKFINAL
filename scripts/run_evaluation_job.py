"""Run the canonical pipeline for a submitted FastAPI batch job."""
import json
import sys
from pathlib import Path

from run_allrack import main


def run(job_path: Path):
    job = json.loads(job_path.read_text())
    params = job['params']
    try:
        main([job['video'], '--start-min', str(params['start_min']), '--end-min', str(params['end_min']),
              '--process-every', str(params['process_every']), '--grace-seconds', str(int(params['grace_seconds'])),
              '--out-dir', job['out_dir']])
    except Exception as error:
        (job_path.parent / 'worker-error.json').write_text(json.dumps({'error': str(error)}))
        raise


if __name__ == '__main__':
    sys.stdin.read()
    run(Path(sys.argv[1]))
