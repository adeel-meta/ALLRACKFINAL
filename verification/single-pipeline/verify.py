"""Run the actual FastAPI upload/job routes in process and the batch CLI separately."""
import asyncio
import json
from pathlib import Path
import subprocess
import sys

import httpx
from native_app import app

ROOT = Path(__file__).resolve().parents[2]
DEST = Path(__file__).parent / 'final'
DEST.mkdir(exist_ok=True)


async def run(name, path):
    cfg={'sampleFps':.5}
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url='http://localhost') as client:
        prefix='/api/video-analysis/jobs'
        r=await client.post(prefix,json=cfg)
        r.raise_for_status()
        job=f'{prefix}/{r.json()["id"]}'
        async def source():
            with path.open('rb') as infile:
                while part := infile.read(1024**2):
                    yield part
        r=await client.put(job+'/source',content=source())
        r.raise_for_status()
        previous=0
        while True:
            r=await client.get(job)
            status=r.json()
            assert status['status'] in ('running','done'), status
            done=status['progress'].get('done',0)
            if done-previous>=30:
                print(name,'API samples',done,flush=True)
                previous=done
            if status['status']=='done':
                break
            await asyncio.sleep(1)
        r=await client.get(job+'/result')
        r.raise_for_status()
        result=r.json()
        (DEST/f'{name}-api.json').write_bytes(r.content)
        for index,event in enumerate(result['events']):
            if event.get('clip'):
                response=await client.get(job+'/clips/'+event['clip'])
                response.raise_for_status()
                (DEST/f'{name}-api-{index}.mp4').write_bytes(response.content)
        await client.delete(job)
    subprocess.run([sys.executable,str(ROOT/'scripts/run_allrack.py'),str(path),'--sample-fps','.5',
                    '--out-dir',str(DEST/f'{name}-batch')],cwd=ROOT,check=True)
    batch=json.loads((DEST/f'{name}-batch/events.json').read_text())
    a=result.pop('elapsedSeconds');b=batch.pop('elapsedSeconds')
    assert result==batch, 'API and CLI results diverged'
    print(name, 'EXACT PARITY',len(result['frames']), 'API',a,'batch',b,result['diagnostics'], flush=True)


async def main():
    await run('test-webm',ROOT/'test-clips/test.webm')
    await run('test2',Path('/home/waisf/Videos/Screencasts/test2.webm'))


if __name__ == '__main__':
    if len(sys.argv) == 3:
        asyncio.run(run(sys.argv[1], Path(sys.argv[2])))
    else:
        asyncio.run(main())
