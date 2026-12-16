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
    def test_forward_motion_can_support_a_turn_but_not_an_unrelated_appearance(self):
        for similarity in (.37, 0.):
            with self.subTest(similarity=similarity):
                tracker = RetainedBoTSORT(ARGS, 5, timestamp_retention=True)
                for tick in range(6):
                    x = 10 + tick * 20
                    out = observe(tracker, [((x, 10, x+60, 190), (1., 0.))], tick/5)
                    if not tick:
                        initial = int(out[0, 4])
                    self.assertEqual(out[:, 4].tolist(), [initial])
                count = tracker.motion_candidates
                feature = (similarity, np.sqrt(1 - similarity**2))
                out = observe(tracker, [((130, 10, 190, 190), feature)], 1.2)
                if similarity:
                    self.assertGreater(tracker.motion_candidates, count)
                    self.assertEqual(out[:, 4].tolist(), [initial])
                else:
                    self.assertEqual(tracker.motion_candidates, count)
                    self.assertFalse(any(int(row[4]) == initial for row in out))

    def test_sparse_lateral_step_keeps_full_body_through_crossing(self):
        tracker = RetainedBoTSORT(ARGS, 5, timestamp_retention=True)
        body = ((100, 100, 180, 300), (1., 0.))
        original = int(observe(tracker, [body], 0)[0, 4])
        step = ((139, 108, 205, 298), (.58, np.sqrt(1 - .58 ** 2)))
        neighbour = ((94, 80, 140, 240), (.56, np.sqrt(1 - .56 ** 2)))
        out = observe(tracker, [neighbour, step], .2)
        self.assertEqual([(int(r[4]), int(r[-1])) for r in out], [(original, 1)])

    def test_similar_upper_body_cannot_steal_a_moving_full_body(self):
        tracker = RetainedBoTSORT(ARGS, 3, timestamp_retention=True)
        body = ((100, 100, 180, 300), (1., 0.))
        original = int(observe(tracker, [body], 0)[0, 4])
        step = ((132, 100, 212, 300), (.58, np.sqrt(1 - .58 ** 2)))
        partial = ((99, 96, 150, 238), (.68, np.sqrt(1 - .68 ** 2)))
        output = observe(tracker, [partial, step], 1/3)
        self.assertEqual([(int(row[4]), int(row[-1])) for row in output], [(original, 1)])

    def test_recent_views_allow_lateral_step_after_turn(self):
        tracker = RetainedBoTSORT(ARGS, 3, timestamp_retention=True)
        original = int(observe(tracker, [A], 0)[0, 4])
        for tick in range(1, 6):
            observe(tracker, [A], tick / 3)
        turned = ((10, 10, 50, 130), (.8, .6))
        observe(tracker, [turned], 2)
        step = ((26, 10, 66, 130), (.52, np.sqrt(1 - .52 ** 2)))
        self.assertEqual(observe(tracker, [step], 7/3)[:, 4].tolist(), [original])

    def test_torso_only_gap_does_not_spawn_a_competing_id(self):
        torso = ((19, 10, 49, 70), (.5, np.sqrt(.75)))
        for fps in (20, 30):
            with self.subTest(fps=fps):
                tracker = RetainedBoTSORT(ARGS, fps, timestamp_retention=True)
                original = int(observe(tracker, [A], 0)[0, 4])
                for i in (1, 2):
                    self.assertEqual(len(observe(tracker, [torso], i / fps)), 0)
                self.assertEqual(tracker.deferred_crops, 2)
                self.assertEqual(observe(tracker, [A], 3 / fps)[:, 4].tolist(), [original])

    def test_unrelated_or_persistent_partial_can_start_its_own_track(self):
        for feature, start in [((0., 1.), .05), ((.5, np.sqrt(.75)), .3)]:
            tracker = RetainedBoTSORT(ARGS, 20, timestamp_retention=True)
            original = int(observe(tracker, [A], 0)[0, 4])
            torso = ((19, 10, 49, 70), feature)
            observe(tracker, [torso], start)
            tracks = observe(tracker, [torso], start + .05)
            self.assertEqual(len(tracks), 1)
            self.assertNotEqual(int(tracks[0, 4]), original)

    def test_torso_does_not_reactivate_a_dormant_lookalike(self):
        tracker = RetainedBoTSORT(ARGS, 20, timestamp_retention=True)
        feature = (.5, np.sqrt(.75))
        old = ((160, 10, 190, 70), feature)
        original = int(observe(tracker, [A, old], 0)[0, 4])
        observe(tracker, [A], .1)
        observe(tracker, [A], 2.)
        torso = ((19, 10, 49, 70), feature)
        self.assertEqual(len(observe(tracker, [torso], 2.05)), 0)
        self.assertEqual(observe(tracker, [A], 2.1)[:, 4].tolist(), [original])

    def test_partial_lookalike_does_not_steal_weak_local_detection(self):
        for fps in (5, 20, 30):
            with self.subTest(fps=fps):
                tracker = RetainedBoTSORT(ARGS, fps, timestamp_retention=True)
                original = int(observe(tracker, [A], 0)[0, 4])
                boxes = Boxes(np.array([[30, 10, 70, 130, .9, 0],
                                        [12, 10, 52, 130, .3, 0]], np.float32), (500, 500))
                features = np.array([[.6, .8], [0., 0.]], np.float32)
                output = tracker.update(boxes, feats=features, timestamp=1 / fps)
                self.assertEqual([(int(row[4]), int(row[-1])) for row in output], [(original, 1)])

    def test_turning_person_keeps_id_after_large_front_views_fill_gallery(self):
        for fps in (5, 20, 30):
            with self.subTest(fps=fps):
                tracker = RetainedBoTSORT(ARGS, fps, timestamp_retention=True)
                original = int(observe(tracker, [A], 0)[0, 4])
                for tick in range(1, fps):
                    observe(tracker, [A], tick / fps)
                for step, angle in enumerate((55, 100, 145)):
                    radians = np.radians(angle)
                    turned = ((11, 10, 49, 130), (np.cos(radians), np.sin(radians)))
                    output = observe(tracker, [turned], 1 + step / 5)
                    self.assertEqual(output[:, 4].tolist(), [original])

    def test_distant_reentry_requires_stronger_appearance(self):
        for feature, expected in [((.6, .8), False), ((1., 0.), True)]:
            with self.subTest(feature=feature):
                tracker = RetainedBoTSORT(ARGS, 5)
                original = int(observe(tracker, [A], 0)[0, 4])
                observe(tracker, [], .2)
                output = observe(tracker, [((260, 10, 300, 130), feature)], 12)
                self.assertEqual(any(int(row[4]) == original for row in output), expected)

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
