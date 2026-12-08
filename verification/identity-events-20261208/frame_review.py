import io,json,subprocess
from pathlib import Path
from PIL import Image,ImageDraw,ImageFont
root=Path(__file__).resolve().parent
font=ImageFont.truetype('/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf',18)
before=json.loads((root/'before.json').read_text()); after=json.loads((root/'after.json').read_text())
for name,source,times,crop in [('test-webm','test-clips/test.webm',[26,28,36,38,40,42],(1000,260,1390,680)),('test2','/home/waisf/Videos/Screencasts/test2.webm',[26,38,46,58,330,370],(950,260,1390,730))]:
 rows={x['t']:x for x in map(json.loads,Path(f'verification/persistence-reid-20261207/{name}-observations.jsonl').read_text().splitlines())}
 sheet=Image.new('RGB',(780,460*len(times)), '#151515')
 for n,t in enumerate(times):
  data=subprocess.check_output(['ffmpeg','-v','error','-threads','2','-ss',str(t),'-i',source,'-frames:v','1','-threads','1','-f','image2pipe','-c:v','png','-'])
  original=Image.open(io.BytesIO(data)).convert('RGB')
  for col,(label,report) in enumerate([('before',before),('after',after)]):
   frame=next(f for f in report[name]['frames'] if f['t']==t)
   im=original.copy(); draw=ImageDraw.Draw(im)
   for person in frame['people']:
    d=rows[t]['persons'][person['index']];box=tuple(d[k] for k in ('x0','y0','x1','y1'))
    draw.rectangle(box,outline='#ff5050',width=3);draw.text((box[0],box[1]-20),f"T{person['id']}",font=font,fill='white',stroke_width=2,stroke_fill='black')
   sheet.paste(im.crop(crop).resize((390,420)),(col*390,n*460+40))
   ImageDraw.Draw(sheet).text((col*390+5,n*460+8),f'{name} {t}s {label}',font=font,fill='white')
 sheet.save(root/f'{name}-identity-review.jpg',quality=90)
