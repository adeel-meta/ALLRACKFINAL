"""Local source-frame evidence and before/after charts; no pipeline or DB writes."""
import io
import json
from pathlib import Path
import subprocess
from PIL import Image, ImageDraw, ImageFont
import matplotlib
matplotlib.use("Agg")
from matplotlib import pyplot as plt

root=Path(__file__).resolve().parent
source=root.parents[1]/"test-clips/test.webm"
rows={r["t"]:r for r in map(json.loads,(root/"test-webm-observations.jsonl").read_text().splitlines())}
before=json.loads((root/"test-webm-before.json").read_text())
after=json.loads((root/"test-webm-after.json").read_text())
font=ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",16)

def frame(t):
    raw=subprocess.check_output(["ffmpeg","-nostdin","-v","error","-threads","2","-ss",str(t),"-i",str(source),"-frames:v","1","-threads","1","-f","image2pipe","-c:v","png","-"])
    return Image.open(io.BytesIO(raw)).convert("RGB")

def overlay(t):
    image=frame(t)
    draw=ImageDraw.Draw(image)
    row=rows[t]
    for d in row["equipment"]:
        color={"dumbbell":"#72ee8a","weight_plate":"#ffcc33","barbell":"#a894ff"}[d["cls"]]
        box=tuple(d[k] for k in ("x0","y0","x1","y1"))
        draw.rectangle(box,outline=color,width=2)
    f=next(f for f in after["frames"] if f["t"]==t)
    for p in f["persons"]:
        draw.rectangle(p["box"],outline="#ff7777",width=2)
        draw.text((p["box"][0],p["box"][1]-18),f'T{p["trackId"]}',font=font,fill="white",stroke_width=2,stroke_fill="black")
    draw.text((20,105),f'{t}s | actual model boxes | plate proposals yellow | person IDs red',font=font,fill="white",stroke_width=2,stroke_fill="black")
    image.save(root/f"detections-{t:03d}.jpg",quality=92)
    return image

def sheet(name,times,crop,size):
    panels=[]
    for t in times:
        raw=frame(t).crop(crop).resize(size)
        panel=Image.new("RGB",(size[0],size[1]+32),"#181818")
        panel.paste(raw,(0,32))
        ImageDraw.Draw(panel).text((10,6),f"Actual source at {t}s (no model boxes)",font=font,fill="white")
        panels.append(panel)
    out=Image.new("RGB",(size[0]*3,(size[1]+32)*((len(panels)+2)//3)),"#111111")
    for i,panel in enumerate(panels):out.paste(panel,((i%3)*size[0],(i//3)*(size[1]+32)))
    out.save(root/name,quality=94)


panels=[]
for t in [36,38,40,42]:
    image=overlay(t).crop((1050,300,1360,600)).resize((620,600))
    panel=Image.new("RGB",(620,630),"#181818");panel.paste(image,(0,30))
    ImageDraw.Draw(panel).text((10,6),f"Source {t}s | current IDs",font=font,fill="white")
    panels.append(panel)
out=Image.new("RGB",(1240,1260))
for i,p in enumerate(panels):out.paste(p,((i%2)*620,(i//2)*630))
out.save(root/"identity-switch-review.jpg",quality=94)
