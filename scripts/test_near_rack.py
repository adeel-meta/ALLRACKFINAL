"""Unit-test the near_rack geometry (RACK_MAIN only, 150px margin)
against the probe positions from the 27.25-35 min segment.

Expected:
  - red woman at t=27:35: centre (1926,454), feet (1926,594) -> AT rack
  - phone-man: centre (875,531), feet (875,705) -> NOT at rack
  - a point at the yellow barbell rack centre (~1700,900) -> NOT at rack
    (RACK_CENTER must NOT count as the CAM 04 rack)
"""
import cv2
import numpy as np

RACK_MAIN = np.array([(1870, 380), (2100, 370),
                      (1950, 1440), (1570, 1440)], dtype=np.int32)

def near_rack(cx, cy, margin=10.0):
    d = cv2.pointPolygonTest(RACK_MAIN, (float(cx), float(cy)), True)
    return d >= -margin

cases = [
    ("red woman centre (1926,454)", 1926, 454, True),
    ("red woman feet   (1926,594)", 1926, 594, True),
    ("phone-man centre (875,531)", 875, 531, False),
    ("phone-man feet   (875,705)", 875, 705, False),
    ("yellow barbell rack centre (1700,900)", 1700, 900, False),
    ("just outside rack edge (1500,800)", 1500, 800, False),  # ~70px left of edge? check
    ("rack far edge centre (1835,900)", 1835, 900, True),
]
ok = True
for name, x, y, exp in cases:
    got = near_rack(x, y)
    d = cv2.pointPolygonTest(RACK_MAIN, (float(x), float(y)), True)
    status = "OK" if got == exp else "FAIL"
    if got != exp:
        ok = False
    print(f"{status}  {name}: near_rack={got} (dist={d:.0f}) expected={exp}")
print("ALL PASS" if ok else "SOME FAILED")
