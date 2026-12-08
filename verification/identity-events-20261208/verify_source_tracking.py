"""One source decode/detector pass, before/after BoT-SORT on identical inputs."""
import importlib.util,json,subprocess,time
from pathlib import Path
import cv2,numpy as np
from backend.pipeline.all_rack_pipeline import Config,VideoAnalysis,prepare
from identity.retained_botsort import RetainedBoTSORT

root=Path(__file__).resolve().parent
spec=importlib.util.spec_from_file_location('before',str(root/'baseline_retained_botsort.py'))
module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module)
state=VideoAnalysis(Config(sampleFps=1,evidence=False),1680,1050)
baseline=module.RetainedBoTSORT(state.tracker.args,1)
updated=state.tracker.update
rows=[];pending={};timer=time.monotonic()
def compare(*args,**kw):
    old=baseline.update(*args,**{k:v for k,v in kw.items() if k!='timestamp'})
    new=updated(*args,**kw)
    pending['before']=old.tolist();pending['after']=new.tolist()
    return new
state.tracker.update=compare
source='/home/waisf/Videos/Screencasts/test2.webm'
proc=subprocess.Popen(['ffmpeg','-nostdin','-v','error','-threads','2','-i',source,'-an','-vf','fps=1:start_time=0:round=up:eof_action=pass','-frames:v','553','-threads','1','-pix_fmt','rgb24','-f','rawvideo','-'],stdout=subprocess.PIPE)
try:
 for t in range(553):
    raw=proc.stdout.read(1680*1050*3)
    if not raw:break
    rgb=np.frombuffer(raw,np.uint8).reshape(1050,1680,3)
    detections=state.person_detections(rgb,prepare(rgb))
    state.people(rgb,detections,float(t))
    row={'t':t,**pending};rows.append(row)
    if t in [26,28,36,38,40,46,58,330,369,370]:
        canvas=cv2.cvtColor(rgb,cv2.COLOR_RGB2BGR)
        for r in pending['after']:
            box=detections[int(r[-1])][0];l,top,right,bottom=map(round,box)
            cv2.rectangle(canvas,(l,top),(right,bottom),(80,230,80),2)
            cv2.putText(canvas,f'T{int(r[4])}',(l,top-5),cv2.FONT_HERSHEY_SIMPLEX,.6,(255,255,255),2)
        cv2.imwrite(str(root/f'source-test2-{t:03d}.jpg'),canvas)
    if t%60==0:print('sample',t,'elapsed',round(time.monotonic()-timer,1),flush=True)
finally:
 proc.stdout.close();proc.wait()
summary={version:{'reportedTracks':len({int(r[4]) for f in rows for r in f[version]}),'maxIssuedId':max(int(r[4]) for f in rows for r in f[version])}for version in ['before','after']}
result={'samples':len(rows),'elapsed':round(time.monotonic()-timer,2),'summary':summary,'frames':rows}
(root/'source-test2-comparison.json').write_text(json.dumps(result))
print(json.dumps({k:v for k,v in result.items() if k!='frames'}),flush=True)
