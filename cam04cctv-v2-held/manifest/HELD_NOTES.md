# cam04cctv-v2-held — held-dumbbell additions (2 frames, 3 verified held boxes)

v1 base: 324 train / 81 val (unchanged val split).
Held frames added to train only:
- testwebm_028.5.jpg — grey-cap man walking away from rack, dumbbell in right hand.
  Held box: v3-proposed, visually verified (conf 0.57).
- nov24_4160.jpg (69:20) — returner at rack, dumbbell in right hand (v3, conf 0.47,
  visually verified) + bent-over-row woman, dumbbell in right hand (hand-drawn,
  visually verified on re-render).

v3 (dumbbell-v3.onnx) proved UNRELIABLE as a held proposer on this footage:
101 added boxes across 47 candidate frames, only 2 verified as genuinely held.
Systematic false positive: same barbell plate-end on the centre yellow rack,
conf 0.59-0.75, in ~40/47 frames. Other FPs: phones, drink cans, weight plates,
towels, shoes, hands/knees/faces, machine parts, loose rack-end regions.
False negatives: missed the 61:34 taker's pair (61:36, both hands visible),
the seated man's dumbbells (40/48/69s), the 28.5s left-hand dumbbell.
45 of 47 candidate frames were REJECTED (0 verified held boxes each).
All rejected frames' v3 boxes were deleted, none included.
One v1 false-positive barbell box (on a woman's torso, nov24_4160) was removed.

## Hand-annotation pass 2 (2026-12-07, +24 frames, +41 verified held boxes)
Hand-drawn TIGHT boxes (magenta renders in /tmp/held-frames/render_hand/, verified
frame-by-frame on re-render; box accepted only if tight around the actual dumbbell).
Every new frame also carries full v1 labels (conf 0.25, imgsz 1280, all 3 classes).
Dedupe: a v1 class-0 box overlapping a hand box at IoU>0.15 was dropped (hand box wins)
— 10 such v1 duplicates removed (3694, 3695, 4049, 030.0, 036.0, 045.0, 047.0,
049.0, 051.0, 070.0); each was render-confirmed to be the same held dumbbell, not a
neighbouring rack dumbbell. (Threshold tightened from 0.5 after renders showed v1
catching the same held dumbbell with a shifted/partial box at IoU 0.17-0.44.)
- 61:34 take, Nov-24 (3694/3695/3696): taker's pair, 2 boxes each = 6.
- Seated man, test.webm: 030.0 grey-cap pair (2); 033.0 handover (seated 1 + grey-cap 1);
  036.0/045.0/047.0/048.0/049.0/051.0 seated upright dumbbell (1 each = 6);
  068.0/069.0/070.0 bench-press pair (2 each = 6). Subtotal 16.
- 028.0: grey-cap pair (2) + woman overhead dumbbell (1) = 3.
- 028.5 (label updated in place): grey-cap LEFT hand (1) + woman overhead (1) = 2 new
  (plus the 1 pre-existing verified right-hand box).
- Row woman, Nov-24: 4049/4051/4053/4288/4290 (1 each = 5).
- Seated incline woman, Nov-24: 4214 (1, box corrected after zoomed re-check),
  4216 (2), 4218 (1), 4288 (1), 4290 (2), 4292 (2) = 9.
REJECTED (no box added): nov24_3697 (taker's dumbbell not clearly visible, box held
only hand/background); test.webm 039.0/040.0/041.0/042.0/054.0/057.0/060.0/063.0/066.0
(seated man's dumbbell occluded by grey-cap man or not in hand); nov24_4292 row
(dumbbell out of the row crop region at that instant).
Total verified held boxes now 44 (41 new + 3 pre-existing). Train 350 / val 81 (val
byte-identical to v1 val, diff -r clean).
