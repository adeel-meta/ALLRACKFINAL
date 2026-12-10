"""Draw the archived calibration for review; never invent a missing slot."""
import argparse
import json
from pathlib import Path

import cv2


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--source', required=True)
    parser.add_argument('--calibration', default='slots-cam04-20261124-2dbox.json')
    parser.add_argument('--out', type=Path, required=True)
    args = parser.parse_args()
    data = json.loads(Path(args.calibration).read_text())
    width, height = data['frame_size']
    slots = data['slots']
    issues = []
    if len(slots) != 32:
        issues.append(f'Expected 32 physical slots; archived file contains {len(slots)}.')
    for i, row in enumerate(slots):
        l,t,r,b = row['box']
        if not 0 <= l < r <= width or not 0 <= t < b <= height:
            issues.append(f"Out-of-frame or invalid box: {row['label']}.")
        for other in slots[:i]:
            a,c,d,e = other['box']
            if min(r,d)>max(l,a) and min(b,e)>max(t,c):
                issues.append(f"Overlap: {row['label']} / {other['label']}.")
    capture = cv2.VideoCapture(args.source)
    ok, frame = capture.read()
    capture.release()
    if not ok:
        raise ValueError('Could not read calibration review frame.')
    if frame.shape[1::-1] != (width,height):
        raise ValueError('Calibration and source dimensions differ.')
    for row in slots:
        l,t,r,b = map(round,row['box'])
        cv2.rectangle(frame,(l,t),(r,b),(0,170,255),2)
        cv2.putText(frame,row['label'],(r+5,(t+b)//2),cv2.FONT_HERSHEY_SIMPLEX,.4,(0,170,255),1)
    args.out.mkdir(parents=True,exist_ok=True)
    report = dict(status='unverified-draft', source=args.source,
        issues=issues, emptyReferencesAvailable=False, missing=data.get('missing'),
        excluded=data.get('excluded'), slots=slots)
    (args.out/'calibration-audit.json').write_text(json.dumps(report,indent=2)+'\n')
    if not cv2.imwrite(str(args.out/'calibration-review.jpg'),frame):
        raise ValueError('Could not save review image.')
    print(json.dumps(dict(status=report['status'],issues=issues),indent=2))


if __name__ == '__main__':
    main()
