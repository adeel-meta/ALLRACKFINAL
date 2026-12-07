import json,subprocess,io
from pathlib import Path
import cv2,numpy as np,onnxruntime as ort
from PIL import Image,ImageDraw
root=Path('verification/crossing-crop-20261207')
opts=ort.SessionOptions();opts.intra_op_num_threads=2;opts.inter_op_num_threads=1
model=ort.InferenceSession('weights/cam04cctv-v1.onnx',opts,providers=['CPUExecutionProvider'])
rows=[json.loads(s)for s in Path('verification/persistence-reid-20261207/test-webm-observations.jsonl').read_text().splitlines()]
def detect(model, x, names, threshold):
    raw = model.run(None, {model.get_inputs()[0].name: x})[0][0]
    scores = raw[4:].max(axis=0)
    classes = raw[4:].argmax(axis=0)
    candidates = np.flatnonzero(scores >= threshold)
    result = []
    for i in candidates[np.argsort(-scores[candidates])]:
        cx, cy, bw, bh = raw[:4, i]
        cls = int(classes[i])
        x0, x1 = [float(np.clip((v - px) / scale, 0, w)) for v in (cx-bw/2, cx+bw/2)]
        y0, y1 = [float(np.clip((v - py) / scale, 0, h)) for v in (cy-bh/2, cy+bh/2)]
        area = (x1-x0)*(y1-y0)
        if area <= 0 or cls >= len(names):
            continue
        duplicate = False
        for old in result:
            if old["cls"] != names[cls]:
                continue
            overlap = max(0, min(x1, old["x1"])-max(x0, old["x0"])) * max(0, min(y1, old["y1"])-max(y0, old["y0"]))
            if overlap / (area+(old["x1"]-old["x0"])*(old["y1"]-old["y0"])-overlap) > .45:
                duplicate = True
                break
        if not duplicate:
            result.append(dict(x0=x0, y0=y0, x1=x1, y1=y1, cls=names[cls], conf=float(scores[i])))
    return result


out=[]
for t in range(20,76,2):
 raw=subprocess.check_output(['ffmpeg','-v','error','-threads','2','-ss',str(t),'-i','test-clips/test.webm','-frames:v','1','-threads','1','-f','image2pipe','-c:v','png','-'])
 image=Image.open(io.BytesIO(raw)).convert('RGB');frame=np.array(image);draw=ImageDraw.Draw(image)
 persons=[p for p in rows[t//2]['persons']if p['conf']>=.4 and p['x0']>1000]
 for idx,p in enumerate(persons):
  bw=p['x1']-p['x0'];bh=p['y1']-p['y0']
  l=max(0,int(p['x0']-.4*bw));top=max(0,int(p['y0']-.15*bh));r=min(1680,int(p['x1']+.4*bw));b=min(1050,int(p['y1']+.15*bh))
  crop=frame[top:b,l:r];h,w=crop.shape[:2];scale=min(640/w,640/h);iw,ih=round(w*scale),round(h*scale);px,py=(640-iw)//2,(640-ih)//2
  inp=np.full((640,640,3),114,np.uint8);inp[py:py+ih,px:px+iw]=cv2.resize(crop,(iw,ih))
  tensor=np.ascontiguousarray(inp.transpose(2,0,1)[None],dtype=np.float32)/255
  dets=detect(model,tensor,['dumbbell','weight_plate','barbell'],.25)
  for d in dets:
   d['x0']+=l;d['x1']+=l;d['y0']+=top;d['y1']+=top
   if d['cls']=='dumbbell':
    draw.rectangle(tuple(d[k]for k in ['x0','y0','x1','y1']),outline='lime',width=2);draw.text((d['x0'],d['y0']),str(round(d['conf'],2)),fill='red')
  out.append(dict(t=t,person=p,crop=[l,top,r,b],detections=dets))
 image.save(root/f'window-crop-{t}.jpg',quality=92)
(root/'window-crop-detections.json').write_text(json.dumps(out))
print('crop diagnostic complete')
