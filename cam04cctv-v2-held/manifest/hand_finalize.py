import cv2, os, json, sys
RAW='/tmp/held-frames/raw'; LAB='/tmp/held-frames/labels'; OUT='/tmp/held-frames/render_hand'
os.makedirs(OUT, exist_ok=True)
summ=json.load(open('/tmp/held-frames/summary.json'))
hand=json.load(open('/tmp/hand_boxes.json'))
# frames whose base label is v1-only already (written by v1_only.py)
V1ONLY={'testwebm_030.0','testwebm_033.0','testwebm_036.0','testwebm_045.0','testwebm_051.0',
        'nov24_3697','nov24_4049','nov24_4051','nov24_4053','nov24_4214','nov24_4216',
        'nov24_4218','nov24_4288','nov24_4290','nov24_4292'}
def iou(a,b):
    x1=max(a[0],b[0]); y1=max(a[1],b[1]); x2=min(a[2],b[2]); y2=min(a[3],b[3])
    iw=max(0,x2-x1); ih=max(0,y2-y1); inter=iw*ih
    ua=(a[2]-a[0])*(a[3]-a[1])+(b[2]-b[0])*(b[3]-b[1])-inter
    return inter/ua if ua>0 else 0.0
def yolo_line(cls,x1,y1,x2,y2,w,h):
    cx=((x1+x2)/2)/w; cy=((y1+y2)/2)/h; bw=(x2-x1)/w; bh=(y2-y1)/h
    return f"{cls} {cx:.6f} {cy:.6f} {bw:.6f} {bh:.6f}"
def xyxy(ln,w,h):
    p=ln.split(); cx,cy,bw,bh=[float(x) for x in p[1:]]
    return [int((cx-bw/2)*w),int((cy-bh/2)*h),int((cx+bw/2)*w),int((cy+bh/2)*h)]
only=sys.argv[1:] if len(sys.argv)>1 else None
for name,boxes in sorted(hand.items()):
    if only and name not in only: continue
    im=cv2.imread(f'{RAW}/{name}.jpg'); h,w=im.shape[:2]
    if name=='testwebm_028.5':
        base=open(f'{LAB}/testwebm_028.5.final.txt').read().strip().split('\n')
    elif name in V1ONLY:
        base=open(f'{LAB}/{name}.txt').read().strip().split('\n')
    else:
        lines=open(f'{LAB}/{name}.txt').read().strip().split('\n')
        n3=summ[name]['v3_added']
        base=lines[:len(lines)-n3] if n3>0 else lines
    # dedupe: drop v1 class-0 boxes with IoU>0.5 vs any hand box
    kept=[]; dropped=0
    for ln in base:
        if int(ln.split()[0])==0:
            bb=xyxy(ln,w,h)
            if any(iou(bb,hb)>0.15 for hb in boxes):
                dropped+=1; continue
        kept.append(ln)
    hand_lines=[yolo_line(0,*b,w,h) for b in boxes]
    final=kept+hand_lines
    open(f'{LAB}/{name}.hand.txt','w').write('\n'.join(final)+'\n')
    # render: v1 boxes thin, hand boxes magenta thick
    vis=im.copy(); th=max(2,int(w/900))
    for ln in kept:
        p=ln.split(); cls=int(p[0]); bb=xyxy(ln,w,h)
        col=(0,200,0) if cls==0 else ((255,120,0) if cls==1 else (0,140,255))
        cv2.rectangle(vis,(bb[0],bb[1]),(bb[2],bb[3]),col,1)
    for b in boxes:
        cv2.rectangle(vis,(b[0],b[1]),(b[2],b[3]),(255,0,255),3)
        cv2.putText(vis,'HELD-hand',(b[0],max(0,b[1]-6)),cv2.FONT_HERSHEY_SIMPLEX,0.8,(255,255,255),2,cv2.LINE_AA)
        cv2.putText(vis,'HELD-hand',(b[0],max(0,b[1]-6)),cv2.FONT_HERSHEY_SIMPLEX,0.8,(255,0,255),1,cv2.LINE_AA)
    cv2.imwrite(f'{OUT}/{name}.jpg',vis,[cv2.IMWRITE_JPEG_QUALITY,88])
    n={0:0,1:0,2:0}
    for ln in final: n[int(ln.split()[0])]+=1
    print(f"{name}: hand={len(boxes)} v1dropped={dropped} total={len(final)} by_class={n}")
print('DONE')
