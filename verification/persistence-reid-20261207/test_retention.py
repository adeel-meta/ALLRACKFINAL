"""Verify lost-track recovery on the actual BoT-SORT adapter using known embeddings."""
from types import SimpleNamespace
import numpy as np
from ultralytics.engine.results import Boxes
from identity.retained_botsort import RetainedBoTSORT

args = SimpleNamespace(track_buffer=60, track_high_thresh=.4, track_low_thresh=.1,
    new_track_thresh=.4, match_thresh=.8, fuse_score=True, gmc_method=None,
    proximity_thresh=.5, appearance_thresh=.8, with_reid=True, model="auto")

def observe(tracker, person=True, embedding=(1., 0.)):
    values = np.array([[10,10,50,130,.9,0]], dtype=np.float32) if person else np.empty((0,6), dtype=np.float32)
    feats = np.array([embedding], dtype=np.float32) if person else np.empty((0,2), dtype=np.float32)
    return tracker.update(Boxes(values,(200,200)), feats=feats)

for fps in [.5,1.,3.]:
    tracker=RetainedBoTSORT(args,fps)
    first=observe(tracker); observe(tracker)
    identity=int(first[0,4])
    for _ in range(int(58*fps)): observe(tracker,False)
    returned=observe(tracker,embedding=(.7, np.sqrt(1-.7**2)))
    assert len(returned) and int(returned[0,4])==identity,(fps,returned)
    assert tracker.max_frames_lost==int(60*fps)
    print("same person recovered at sample fps",fps,"ID",identity)
    assert all(len(gallery) <= 5 for gallery in tracker.identity_gallery.values())
    for _ in range(int(62*fps)): observe(tracker,False)
    observe(tracker)
    expired=observe(tracker)
    assert len(expired) and int(expired[0,4]) != identity,(fps,expired)
    print("expired ID was not reused",fps,int(expired[0,4]))

tracker=RetainedBoTSORT(args,1)
first=observe(tracker);observe(tracker)
for _ in range(10):observe(tracker,False)
different=observe(tracker,embedding=(0.,1.))
different=observe(tracker,embedding=(0.,1.))
assert len(different) and different[0,4]!=first[0,4]
print("different appearance gets a new ID",int(first[0,4]),int(different[0,4]))
