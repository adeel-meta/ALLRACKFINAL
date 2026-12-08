"""Same saved detections/embeddings; no model inference or DB writes."""
import importlib.util
import json
import sys
from pathlib import Path
from types import SimpleNamespace
import numpy as np
from ultralytics.engine.results import Boxes
from identity.retained_botsort import RetainedBoTSORT

if len(sys.argv)>2:
    spec=importlib.util.spec_from_file_location('before',sys.argv[2]); module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module)
    Tracker=module.RetainedBoTSORT
else: Tracker=RetainedBoTSORT
report={}
for name in ('test-webm','test2'):
    args=SimpleNamespace(track_buffer=60,track_high_thresh=.4,track_low_thresh=.1,new_track_thresh=.4,
        match_thresh=.75,fuse_score=True,gmc_method=None,proximity_thresh=.45,appearance_thresh=.65,with_reid=True,model='auto')
    tracker=Tracker(args,.5)
    rows=[]; ids=set(); births=0
    for line in Path(f'verification/persistence-reid-20261207/{name}-observations.jsonl').read_text().splitlines():
        frame=json.loads(line)
        dets=frame['persons']; features=frame['embeddings']
        # Saved observations have high-confidence persons only.
        boxes=np.asarray([[d[k] for k in ('x0','y0','x1','y1','conf')]+[0] for d in dets],np.float32).reshape(-1,6)
        vectors=np.empty(len(features),dtype=object)
        vectors[:]=[np.asarray(f,np.float32) if f is not None else None for f in features]
        out=tracker.update(Boxes(boxes,(frame['height'],frame['width'])),feats=vectors)
        visible=[{'id':int(r[4]),'index':int(r[-1]),'box':r[:4].tolist()} for r in out]
        ids.update(p['id'] for p in visible)
        rows.append(dict(t=frame['t'],people=visible))
    report[name]=dict(samples=len(rows),reportedTracks=len(ids),maxIssuedId=max(ids,default=0),frames=rows)
Path(sys.argv[1]).write_text(json.dumps(report))
print(json.dumps({k:{a:b for a,b in v.items() if a!='frames'} for k,v in report.items()}))
