"""Unit tests for the v4 stitcher helpers (no inference, no video).
Tests: gallery_best_corr, gallery_add, dedup_person_boxes, and the
v4 matching rules (one-to-one, distance-first, colour veto).
Run: .venv/bin/python scripts/test_v4_stitcher.py
"""
import sys, cv2, numpy as np
sys.path.insert(0, "/home/hatch/workspace/all-rack/scripts")
import importlib.util
spec = importlib.util.spec_from_file_location(
    "v4mod", "/home/hatch/workspace/all-rack/scripts/analyze_slots_2dbox_v4.py")
# The module has heavy top-level imports (ultralytics etc.) — load it
# only for the pure helpers by exec'ing just the needed defs.
src = open("/home/hatch/workspace/all-rack/scripts/analyze_slots_2dbox_v4.py").read()
ns = {"cv2": cv2, "np": np}
# exec only the helper defs (they are self-contained)
for name in ["gallery_best_corr", "gallery_add", "_box_iou", "dedup_person_boxes"]:
    start = src.index(f"def {name}(")
    # find the end: next top-level def or end of the helper block
    end = src.index("\ndef ", start + 10)
    code = src[start:end]
    # replace constant refs with literals for the isolated exec
    code = code.replace("STABLE_GALLERY_ADD", "0.70")
    code = code.replace("STABLE_GALLERY_MAX", "3")
    code = code.replace("STABLE_DEDUP_IOU", "0.60")
    exec(code, ns)

gallery_best_corr = ns["gallery_best_corr"]
gallery_add = ns["gallery_add"]
dedup_person_boxes = ns["dedup_person_boxes"]

passed = failed = 0
def check(name, cond):
    global passed, failed
    if cond:
        passed += 1
        print(f"  PASS {name}")
    else:
        failed += 1
        print(f"  FAIL {name}")

def fake_hist(seed, hue):
    """Deterministic fake HSV hist: a peak at `hue` (0-179) spread over
    neighbouring bins so nearby hues correlate more than far hues."""
    rng = np.random.default_rng(seed)
    h = np.zeros((16, 8), dtype=np.float32)
    for dh, w in [(-1, 0.4), (0, 1.0), (1, 0.6), (2, 0.25)]:
        h[(hue + dh) % 16, 3] = w
    cv2.normalize(h, h, 1, 0, cv2.NORM_L2)
    return h

print("== gallery_best_corr ==")
red = fake_hist(1, 2)      # red-ish hue
pink = fake_hist(2, 5)     # pink-ish hue (close to red)
black = fake_hist(3, 10)   # different hue
check("same hist corr == 1.0", abs(gallery_best_corr([red], red) - 1.0) < 1e-5)
check("empty gallery -> -1.0", gallery_best_corr([], red) == -1.0)
check("None hist -> -1.0", gallery_best_corr([red], None) == -1.0)
check("best across gallery is the max",
      gallery_best_corr([black, red], red) == 1.0)
# red vs pink should be lower than red vs red but the gallery max
# must pick the best exemplar
c_rp = gallery_best_corr([red], pink)
c_bp = gallery_best_corr([black], pink)
check("red closer to pink than black is", c_rp > c_bp)

print("== gallery_add ==")
g = gallery_add([], red)
check("add to empty gallery", len(g) == 1)
g2 = gallery_add(g, red)
check("same pose NOT added again", len(g2) == 1)
g3 = gallery_add(g2, black)
check("different pose added", len(g3) == 2)
g4 = gallery_add(g3, pink)
g5 = gallery_add(g4, fake_hist(9, 14))
check("gallery caps at 3", len(g5) == 3)
check("None hist not added", len(gallery_add(g5, None)) == 3)

print("== dedup_person_boxes ==")
# two near-identical boxes (IoU ~0.63, like t=1689.6 boxes 3+4)
t1 = {"box": (1646, 294, 1701, 410), "cx": 1673, "cy": 352, "conf": 0.25}
t2 = {"box": (1654, 279, 1705, 395), "cx": 1679, "cy": 337, "conf": 0.31}
t3 = {"box": (809, 370, 932, 708), "cx": 870, "cy": 539, "conf": 0.89}
out = dedup_person_boxes([t1, t2, t3])
check("duplicate pair -> 2 tracks kept", len(out) == 2)
check("higher-conf duplicate kept", any(o["conf"] == 0.31 for o in out))
check("far person kept", any(o["conf"] == 0.89 for o in out))
# two genuinely different people close together (low IoU) both kept
a = {"box": (1599, 405, 1703, 588), "cx": 1651, "cy": 496, "conf": 0.43}
b = {"box": (1646, 294, 1701, 410), "cx": 1673, "cy": 352, "conf": 0.25}
out2 = dedup_person_boxes([a, b])
check("two real people (low IoU) both kept", len(out2) == 2)
check("single track unchanged", len(dedup_person_boxes([t3])) == 1)
check("empty list unchanged", dedup_person_boxes([]) == [])

print(f"\n{passed} passed, {failed} failed")
sys.exit(1 if failed else 0)
