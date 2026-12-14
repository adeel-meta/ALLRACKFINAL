import unittest
from types import SimpleNamespace
import numpy as np
from ultralytics.engine.results import Boxes
from identity.retained_botsort import RetainedBoTSORT
from backend.pipeline.all_rack_pipeline import score

ARGS=SimpleNamespace(track_buffer=60,track_high_thresh=.4,track_low_thresh=.1,new_track_thresh=.4,
    match_thresh=.75,fuse_score=True,gmc_method=None,proximity_thresh=.45,appearance_thresh=.65,with_reid=True,model='auto')

def observe(tracker, rows, t):
    boxes=np.asarray([(*box,.9,0) for box,feature in rows],np.float32).reshape(-1,6)
    vectors=np.asarray([feature for box,feature in rows],np.float32).reshape(-1,2)
    return tracker.update(Boxes(boxes,(500,500)),feats=vectors,timestamp=t)

A=((10,10,50,130),(1.,0.)); B=((10,10,50,130),(0.,1.))

def transition(kind,t,item,slot=None):
    return dict(kind=kind,t=t,confirmedAt=t+2,trackId=1,item=item,slot=slot,crossing=False)

class Regressions(unittest.TestCase):
    def test_overlap_cleanup_retains_both_people(self):
        tracker=RetainedBoTSORT(ARGS,1)
        old=int(observe(tracker,[A],0)[0,4]);observe(tracker,[A],1)
        observe(tracker,[],2)
        observe(tracker,[B],3)
        new=int(observe(tracker,[B],4)[0,4]);self.assertNotEqual(old,new)
        self.assertIn(old,[p.track_id for p in tracker.lost_stracks])
        observe(tracker,[],5)
        recovered=observe(tracker,[A],6)
        self.assertEqual(int(recovered[0,4]),old)

    def test_large_motion_does_not_allocate_another_id(self):
        tracker=RetainedBoTSORT(ARGS,1)
        old=int(observe(tracker,[A],0)[0,4])
        moved=((220,10,260,130),(1.,0.))
        recovered=observe(tracker,[moved],1)
        self.assertEqual(int(recovered[0,4]),old)

    def test_active_identity_is_not_stolen_by_a_lost_lookalike(self):
        tracker=RetainedBoTSORT(ARGS,1)
        lookalike=((210,10,250,130),(.6,.8))
        first=observe(tracker,[A,lookalike],0)
        old=int(first[0,4])
        observe(tracker,[A],1)
        moved=((200,10,240,130),(1.,0.))
        out=observe(tracker,[moved],2)
        self.assertEqual(int(out[0,4]),old)

    def test_different_appearance_not_assigned_by_active_iou(self):
        tracker=RetainedBoTSORT(ARGS,1)
        old=int(observe(tracker,[A],0)[0,4])
        opposite=((10,10,50,130),(-1.,0.))
        observe(tracker,[opposite],1)
        out=observe(tracker,[opposite],2)
        self.assertNotEqual(int(out[0,4]),old)

    def test_recent_unambiguous_geometry_accepts_moderate_appearance_change(self):
        tracker = RetainedBoTSORT(ARGS, 3)
        original = int(observe(tracker, [A], 0)[0, 4])
        turned = ((11, 11, 51, 131), (.5, np.sqrt(.75)))
        output = observe(tracker, [turned], 1/3)
        self.assertEqual(int(output[0, 4]), original)

    def test_moderate_appearance_change_does_not_resolve_overlapping_detections(self):
        tracker = RetainedBoTSORT(ARGS, 3)
        original = int(observe(tracker, [A], 0)[0, 4])
        left = ((9, 10, 49, 130), (.5, np.sqrt(.75)))
        right = ((11, 10, 51, 130), (.5, -np.sqrt(.75)))
        output = observe(tracker, [left, right], 1/3)
        self.assertNotIn(original, output[:, 4] if len(output) else [])

    def test_short_missed_detection_recovers_the_same_visible_person(self):
        tracker = RetainedBoTSORT(ARGS, 5, timestamp_retention=True)
        original = int(observe(tracker, [A], 0)[0, 4])
        observe(tracker, [], .2)
        self.assertIn(original, [track.track_id for track in tracker.lost_stracks])
        turned = ((12, 11, 52, 131), (.5, np.sqrt(.75)))
        recovered = observe(tracker, [turned], .4)
        self.assertEqual(recovered[:, 4].tolist(), [original])

    def test_brief_loss_fallback_does_not_merge_crossing_people_or_long_gaps(self):
        turned = ((11, 10, 51, 130), (.5, np.sqrt(.75)))
        competing = ((9, 10, 49, 130), (.5, -np.sqrt(.75)))
        for detections, time in (([turned, competing], .2), ([turned], .8), ([B], .2)):
            with self.subTest(detections=detections, time=time):
                tracker = RetainedBoTSORT(ARGS, 5, timestamp_retention=True)
                original = int(observe(tracker, [A], 0)[0, 4])
                observe(tracker, [], .1)
                recovered = observe(tracker, detections, time)
                self.assertNotIn(original, recovered[:, 4].tolist() if len(recovered) else [])
                self.assertIn(original, [track.track_id for track in tracker.lost_stracks])

    def test_sixty_seconds_uses_video_clock_not_update_count(self):
        tracker=RetainedBoTSORT(ARGS,5)
        old=int(observe(tracker,[A],0)[0,4]);observe(tracker,[],1)
        self.assertEqual(int(observe(tracker,[A],60)[0,4]),old)
        observe(tracker,[],61);observe(tracker,[A],121)
        out=observe(tracker,[A],122)
        self.assertNotEqual(int(out[0,4]),old)

    def test_native_tracking_keeps_retention_when_updates_exceed_the_rule_clock(self):
        tracker = RetainedBoTSORT(ARGS, 1, timestamp_retention=True)
        original = int(observe(tracker, [A], 0)[0, 4])
        for frame in range(1, 80):
            observe(tracker, [], frame / 20)
        self.assertEqual(int(observe(tracker, [A], 4)[0, 4]), original)
        observe(tracker, [], 65)
        observe(tracker, [A], 65.05)
        self.assertNotEqual(int(observe(tracker, [A], 65.1)[0, 4]), original)

    def test_ambiguous_returning_identity_not_forced(self):
        tracker=RetainedBoTSORT(ARGS,1)
        right=((210,10,250,130),(1.,0.))
        observe(tracker,[A,right],0);observe(tracker,[A,right],1)
        observe(tracker,[],2)
        for track in tracker.lost_stracks:
            tracker.last_boxes[track.track_id]=np.array([110,10,150,130])
        uncertain=((110,10,150,130),(1.,0.))
        out=observe(tracker,[uncertain],3)
        self.assertFalse(len(out)) # New tentative identity, not either retained ID.

    def test_same_review_incident_preserves_item_observations(self):
        frames=[dict(t=t,slotsOccupied=27) for t in range(380)]
        transitions=[transition('RETURN',369,12),transition('RETURN',369,13)]
        event,=score(transitions,frames,{1:{'score':0}},300)
        self.assertEqual(len(event['observations']),2)
        self.assertFalse(event['scored']);self.assertEqual(event['points'],0)

    def test_distinct_slots_and_times_not_collapsed(self):
        frames=[dict(t=t,slotsOccupied=27) for t in range(380)]
        events=score([transition('RETURN',369,12,0),transition('RETURN',369,13,1),
            transition('RETURN',370,14)],frames,{1:{'score':0}},300)
        self.assertEqual(len(events),3)

    def test_two_matched_items_keep_two_returns(self):
        frames=[dict(t=t,slotsOccupied=27) for t in range(380)]
        events=score([transition('TAKE',100,12),transition('TAKE',100,13),
            transition('RETURN',369,12),transition('RETURN',369,13)],frames,{1:{'score':0}},300)
        returns=[e for e in events if e['kind']=='RETURN']
        self.assertEqual(len(returns),2);self.assertEqual([e['points'] for e in returns],[1,1])

    def test_repeated_transition_cannot_double_award(self):
        frames=[dict(t=t,slotsOccupied=27) for t in range(380)]
        event=transition('RETURN',369,12)
        events=score([transition('TAKE',100,12),event,event],frames,{1:{'score':0}},300)
        self.assertEqual(len([e for e in events if e['kind']=='RETURN']),1)

if __name__=='__main__':unittest.main()
