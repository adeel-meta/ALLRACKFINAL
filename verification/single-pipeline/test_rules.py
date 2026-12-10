"""Checks against the Python implementation used for both Lab and batch runs."""
import unittest
from unittest.mock import patch
import numpy as np

from backend.pipeline.all_rack_pipeline import (Config, RACK_MAIN, RackCrossingReview,
    CarryMotion, CarryOwnership, EquipmentTracks, RackPersistence, SlotHistory, VideoAnalysis,
    align_slot_evidence, camera_calibration, event_windows, identities_for, merge_person_detections, score,
    track_for_wrist_contact)
from backend.pipeline.slot_appearance import (cam04_reference, cam04_view, observe_slot_changes,
    read_cam04_position, read_slot_appearance, registered_cam04, unique_grip_contact, unique_wrist_contact,
    WristContact, wrist_track_across_gap)


def transition(kind, t, track, item, slot=None):
    return dict(kind=kind, t=t, confirmedAt=t, trackId=track, item=item, slot=slot, crossing=False)


LOCAL_CONTACT = WristContact((0, 0, 100, 100), ((4.33, (20, 10, 70, 100)), (4.67, (20, 10, 70, 100))))


class PipelineRules(unittest.TestCase):
    def test_cam04_saved_zones_are_default_and_are_independent_per_run(self):
        saved = camera_calibration()
        first, second = Config(), Config()
        self.assertEqual(first.zones['rackMain'], saved['rackMain'])
        self.assertEqual(saved['native'], {'w':2560,'h':1440})
        self.assertIsNone(first.slotBoxes)
        first.zones['rackMain'][0][0] = 0
        self.assertEqual(second.zones['rackMain'][0], [1924,540])
        self.assertEqual(Config(zones={}).zones, {})

    def test_carry_ownership_requires_motion_and_rejects_overlapping_people(self):
        gate = CarryOwnership(1,1)
        def person(left=0, tid=1):
            return dict(trackId=tid,box=(left,0,left+100,200),weak=False)
        self.assertIsNone(gate.update(1,(40,90,60,110),[person()],0))
        self.assertIsNone(gate.update(1,(40,90,60,110),[person()],1))
        owner = gate.update(1,(60,90,80,110),[person(20)],2)
        self.assertEqual(owner['trackId'],1)
        self.assertIsNone(gate.update(1,(60,90,80,110),[person(20),person(25,2)],3))
        self.assertIsNone(gate.update(1,(60,90,80,110),[person(20)],4))

    def test_fixed_rack_box_does_not_create_crossing_review(self):
        review = RackCrossingReview(np.asarray(RACK_MAIN,np.float32),1,start=50)
        def weight(x,y):
            return ((x-10,y-10,x+10,y+10),'dumbbell',.8)
        review.update([weight(1863,561)],-1)
        review.update([weight(1863,561)],0)
        review.update([weight(1863,561)],1)
        review.update([weight(1818,555)],1.33)
        review.update([weight(1863,561)],2)
        review.update([weight(1863,561)],3)
        review.update([weight(1863,561)],4)
        self.assertTrue(review.candidates)
        self.assertEqual(review.events([dict(t=1,slotsOccupied=19)],[]),[])

    def test_crossing_cannot_jump_between_two_visible_weights(self):
        review = RackCrossingReview(np.asarray(RACK_MAIN,np.float32),1,start=50)
        def weight(x,y):
            return ((x-10,y-10,x+10,y+10),'dumbbell',.8)
        review.update([weight(1836,533)],10)
        review.update([weight(1832,532),weight(1681,498)],11)
        self.assertTrue(review.candidates)
        self.assertEqual(review.events([dict(t=10,slotsOccupied=19)],[]),[])

    def test_offline_identity_stitching_rejects_simultaneous_and_ambiguous_tracks(self):
        from collections import defaultdict
        def track(a, b):
            return dict(firstT=a, lastT=b, frames=20, carryingFrames=0, score=0)
        tracks = {1:track(0,10), 2:track(11,20), 3:track(11,20)}
        galleries = {i:[(1,np.array([1.,0.]))] for i in tracks}
        groups, _ = identities_for(tracks, galleries, defaultdict(set))
        self.assertTrue(all(len(group['trackIds']) == 1 for group in groups))
        groups, _ = identities_for({1:tracks[1],2:tracks[2]},
                                  {1:galleries[1],2:galleries[2]},defaultdict(set))
        self.assertEqual(groups[0]['trackIds'], [1,2])

    def test_equipment_motion_preserves_unique_item_and_rejects_ambiguity(self):
        def det(x, label='dumbbell'):
            return ((x, 0, x+20, 20), label, .8)
        tracker = EquipmentTracks()
        first = list(tracker.update([det(0)], 0))[0][0]
        self.assertEqual(list(tracker.update([det(40)], .33))[0][0], first)
        # Same geometry but a different equipment class must not inherit ID.
        self.assertNotEqual(list(tracker.update([det(40,'barbell')], .66))[0][0], first)
        crowded = EquipmentTracks()
        ids = {key for key, _ in crowded.update([det(0), det(60)], 0)}
        new = list(crowded.update([det(30)], .33))[0][0]
        self.assertNotIn(new, ids)
        overlap = EquipmentTracks()
        ids = {key for key, _ in overlap.update([det(0), det(10)], 0)}
        self.assertNotIn(list(overlap.update([det(5)], 1))[0][0], ids)
        self.assertNotIn(list(overlap.update([det(0)], 3))[0][0], ids)

    def test_pickup_needs_rest_and_return_needs_release_and_settle(self):
        rack = np.asarray([(100, 0), (200, 0), (200, 200), (100, 200)], np.float32)
        owner = dict(trackId=1, box=(50, 10, 120, 130))
        positions = [(112, None), (112, None), (107, owner), (87, owner),
                     (91, owner), (108, None), (108, None), (108, None), (108, None)]
        for begin, expected in ((0, ['TAKE', 'RETURN']), (2, ['RETURN'])):
            move = CarryMotion(rack, 1, 1, lambda _point: False)
            for t, (x, person) in enumerate(positions[begin:], begin):
                move.update(7, (x-6, 62, x+6, 74), None, person, False, True, t)
            self.assertEqual([e['kind'] for e in move.events], expected)
            self.assertEqual(move.events[-1]['t'], 5)
            frames = [dict(t=t, slotsOccupied=32) for t in range(9)]
            returned = next(e for e in score(move.events, frames, {1: {'score': 0}}, 300)
                            if e['kind'] == 'RETURN')
            self.assertEqual(returned['points'], int(begin == 0))

    def test_slot_evidence_links_only_one_motion_per_vacancy_boundary(self):
        boxes = [(0, 0, 20, 20), (20, 0, 40, 20)]
        take = dict(transition('TAKE', 10, 1, 7), point=(10, 10))
        release = dict(transition('RETURN', 30, 2, 9), point=(10, 10))
        flips = [(0, 11, 'TAKE'), (0, 31, 'RETURN')]
        first, second = align_slot_evidence([take, release], flips, boxes)
        self.assertEqual((first['vacancy'], first['vacancyClosedAt']), (second['vacancy'], 31))
        competitor = dict(take, item=12, t=10.5)
        self.assertTrue(all('vacancy' not in motion for motion in
                            align_slot_evidence([take, competitor], flips, boxes)))

    def test_calibrated_crop_reads_both_states_and_resets_after_occlusion(self):
        occupied = np.full((2, 2, 3), 210.)
        empty = np.full((2, 2, 3), 150.)
        for image, expected in ((occupied - 6, 'occupied'), (empty + 6, 'empty'),
                                ((occupied + empty) / 2, 'unknown')):
            self.assertEqual(read_slot_appearance(image, occupied, empty, max_error=19, min_margin=16), expected)

        readings = [(t, 'occupied') for t in range(4)] + [(t, 'empty') for t in range(4, 9)]
        readings += [(9, 'unknown'), (10, 'unknown')] + [(t, 'empty') for t in range(11, 22)]
        readings += [(t, 'occupied') for t in range(22, 26)]
        changes = observe_slot_changes(readings, SlotHistory(2), 1)
        self.assertEqual([(e.kind, e.previous_visible_at, e.changed_at, e.confirmed_at) for e in changes],
                         [('TAKE', 3, 11, 21), ('RETURN', 21, 22, 24)])

    def test_short_occlusion_pauses_hold_without_moving_action_time(self):
        readings = [(t, 'empty') for t in range(11)]
        readings += [(11, 'occupied'), (12, 'occupied'), (13, 'unknown'),
                     (14, 'occupied'), (15, 'occupied')]
        change, = observe_slot_changes(readings, SlotHistory(2), 1)
        self.assertEqual((change.kind, change.changed_at, change.confirmed_at), ('RETURN', 11, 15))

    def test_slot_wrist_match_rejects_competing_or_unassigned_person(self):
        sightings = [(1, 7, 15), (1.33, 7, 9)]
        self.assertEqual(unique_wrist_contact(sightings), (1.33, 7, 9))
        for alternate in (None, 8):
            self.assertIsNone(unique_wrist_contact(sightings + [(1.67, alternate, 10)]))
        self.assertIsNone(unique_wrist_contact([(1, 7, 15), (1, 7, 9)]))

    def test_unassigned_wrist_requires_same_isolated_body_before_and_after(self):
        body = (20, 10, 70, 110)
        previous = (18, 10, 69, 108)
        following = (23, 10, 72, 112)
        other = (90, 10, 140, 110)
        frames = [{previous: 7}, {other: 8}, {body: None, other: 8}, {following: 7}]
        self.assertEqual(wrist_track_across_gap(frames, 2, body, 5), 7)
        self.assertIsNone(wrist_track_across_gap(frames, 2, body, 3))
        self.assertIsNone(wrist_track_across_gap(frames[:-1], 2, body, 5))
        self.assertIsNone(wrist_track_across_gap(frames[:-1] + [{following: 8}], 2, body, 5))
        competing = (35, 12, 80, 103)
        self.assertIsNone(wrist_track_across_gap(
            frames[:2] + [{body: None, competing: 8}, frames[-1]], 2, body, 5))
        self.assertIsNone(wrist_track_across_gap(
            [frames[0], {previous: None}, *frames[2:]], 2, body, 5))

    def test_wrist_contact_requires_the_same_real_track_on_two_samples(self):
        person = dict(trackId=7, box=(20, 10, 70, 130), weak=False)
        frames = [dict(t=at, persons=[person]) for at in (4.33, 4.67)]
        self.assertEqual(track_for_wrist_contact(LOCAL_CONTACT, frames), 7)
        self.assertIsNone(track_for_wrist_contact(LOCAL_CONTACT, frames[:1]))
        other = dict(person, trackId=8)
        self.assertIsNone(track_for_wrist_contact(LOCAL_CONTACT, [frames[0], dict(t=4.67, persons=[other])]))
        self.assertIsNone(track_for_wrist_contact(LOCAL_CONTACT, [frames[0], dict(t=4.67, persons=[person, other])]))

    def test_continuous_pose_can_anchor_an_event_after_one_real_track_switch(self):
        box = (20, 10, 70, 100)
        before = dict(trackId=34, box=box, weak=False)
        after = dict(trackId=147, box=box, weak=False)
        times = [1, 1.3, 1.6, 1.9]
        contact = WristContact((0, 0, 100, 100), tuple((t, box) for t in times))
        frames = [dict(t=t, persons=[person]) for t, person in zip(times, [before, before, after, after])]
        self.assertEqual(track_for_wrist_contact(contact, frames), 147)
        self.assertIsNone(track_for_wrist_contact(contact, frames[:-1]))
        self.assertIsNone(track_for_wrist_contact(contact, [
            *frames[:2], dict(t=1.6, persons=[after, before]), frames[-1]]))
        gap = WristContact(contact.crop, ((1, box), (1.3, box), (2, box), (2.3, box)))
        missing = [*frames[:2], dict(t=2, persons=[after]), dict(t=2.3, persons=[after])]
        self.assertIsNone(track_for_wrist_contact(gap, missing))

    def test_reference_requires_camera_registration_and_supported_view(self):
        reference = cam04_reference()
        position = reference['positions'][0]
        view = cam04_view(2560, 1440)
        rgb = np.zeros((1440, 2560, 3), np.uint8)
        (left, top, right, bottom), occupied, _ = position['patches'][0]
        rgb[top:bottom, left:right] = occupied
        self.assertFalse(registered_cam04(rgb, reference, view))
        for (left, top, right, bottom), pixels in reference['nativeAnchors']:
            rgb[top:bottom, left:right] = pixels
        self.assertTrue(registered_cam04(rgb, reference, view))
        self.assertFalse(registered_cam04(rgb[:420], reference, view))
        self.assertEqual(read_cam04_position(rgb, position, view), 'occupied')
        self.assertIsNone(VideoAnalysis(Config(), 1280, 720).appearance)
        self.assertIsNone(VideoAnalysis(Config(cam04SlotAppearance=False), 2560, 1440).appearance)
        self.assertIsNone(VideoAnalysis(Config(skipUnchanged=True), 1680, 1050).appearance)
        self.assertEqual([p['id'] for p in VideoAnalysis(Config(), 1680, 1050).appearance['positions']], ['upper-pair'])

    def test_pair_requires_two_changed_pockets_and_two_hands_on_one_track(self):
        reference = cam04_reference()
        pair = next(position for position in reference['positions'] if position['id'] == 'upper-pair')
        rgb = np.zeros((1440, 2560, 3), np.uint8)
        for index, ((x, y, r, b), occupied, empty) in enumerate(pair['patches']):
            rgb[y:b, x:r] = empty if index else occupied
        view = cam04_view(2560, 1440)
        self.assertEqual(read_cam04_position(rgb, pair, view), 'unknown')
        (x, y, r, b), _, empty = pair['patches'][0]
        rgb[y:b, x:r] = empty
        self.assertEqual(read_cam04_position(rgb, pair, view), 'empty')
        first = [(1, 7, 0, 4), (1.2, 7, 0, 3)]
        second = [(1, 7, 1, 8), (1.2, 7, 1, 7)]
        self.assertEqual(unique_grip_contact([first, second]), (1.2, 7, 3))
        self.assertIsNone(unique_grip_contact([first, first]))
        self.assertIsNone(unique_grip_contact([first, second[:1]]))
        self.assertIsNone(unique_grip_contact([first, second + [(1.4, 8, 1, 4)]]))
        shared = first + second
        self.assertIsNone(unique_grip_contact([shared, shared], sequential=True))
        shared = first + [(2, 7, 1, 8), (2.2, 7, 1, 6)]
        self.assertEqual(unique_grip_contact([shared, shared], sequential=True), (1.2, 7, 3))

    def test_intermediate_frames_record_reference_evidence_without_detector_calls(self):
        analysis = VideoAnalysis(Config(sampleFps=1), 1680, 1050)
        with (patch('backend.pipeline.all_rack_pipeline.registered_cam04', return_value=True),
              patch('backend.pipeline.all_rack_pipeline.read_cam04_position', return_value='empty'),
              patch('backend.pipeline.all_rack_pipeline.detect') as detect):
            analysis.intermediate(None, 1/3)
            analysis.intermediate(None, 2/3)
        detect.assert_not_called()
        self.assertEqual(analysis.appearance_step, 1/3)
        self.assertEqual(analysis.appearance_reads['upper-pair'], [(1/3, 'empty'), (2/3, 'empty')])

    def test_pair_without_calibrated_pickup_grips_stays_review_only(self):
        analysis = VideoAnalysis(Config(), 2560, 1440)
        analysis.appearance_reads['upper-end-pair'] = [(t, 'occupied' if t < 5 else 'empty') for t in range(17)]
        transitions = []
        with patch('backend.pipeline.all_rack_pipeline.verify_wrist_contact') as verify:
            diagnostics = analysis.add_appearance_evidence(transitions, 'sample.mkv', 17, lambda: None)
        verify.assert_not_called()
        self.assertEqual(transitions, [])
        self.assertEqual(diagnostics['ambiguousInteractions'], 1)

    def test_reference_attaches_to_existing_take_without_duplicating_it(self):
        analysis = VideoAnalysis(Config(), 2560, 1440)
        analysis.appearance_reads['upper'] = [(t, 'occupied' if t < 5 or t >= 18 else 'empty') for t in range(30)]
        take = dict(transition('TAKE', 5, 7, item=4), point=(2023, 548))
        analysis.tracks = {7: {'score': 0}}
        transitions = [take]
        with patch('backend.pipeline.all_rack_pipeline.verify_wrist_contact', return_value=LOCAL_CONTACT) as verify:
            diagnostics = analysis.add_appearance_evidence(transitions, 'sample.mkv', 30, lambda: None)
        self.assertEqual(verify.call_count, 1)
        self.assertEqual(diagnostics['supportedInteractions'], 2)
        frames = [dict(t=t, slotsOccupied=32) for t in range(30)]
        events = score(transitions, frames, analysis.tracks, grace=300)
        self.assertEqual([(e['kind'], e['points']) for e in events], [('TAKE', 0), ('RETURN', 1)])
        self.assertIsNone(events[1]['slot'])
        self.assertEqual(event_windows(events[1], events, 30, 300), [dict(start=16, end=28)])

    def test_reference_never_links_through_a_long_visibility_gap(self):
        analysis = VideoAnalysis(Config(), 2560, 1440)
        analysis.appearance_reads['upper'] = ([(t, 'occupied' if t < 5 else 'empty') for t in range(19)] +
                                     [(t, 'unknown') for t in range(19, 26)] +
                                     [(t, 'empty' if t < 37 else 'occupied') for t in range(26, 52)])
        transitions = []
        with patch('backend.pipeline.all_rack_pipeline.verify_wrist_contact', return_value=LOCAL_CONTACT):
            analysis.add_appearance_evidence(transitions, 'sample.mkv', 52, lambda: None)
        self.assertEqual([e['kind'] for e in transitions], ['TAKE', 'RETURN'])
        frames = [dict(t=t, slotsOccupied=32, slotObservations=['empty']) for t in range(52)]
        events = score(transitions, frames, analysis.tracks, grace=20)
        self.assertEqual(sum(abs(event['points']) for event in events), 0)

    def test_reference_change_with_ambiguous_wrist_is_review_only(self):
        analysis = VideoAnalysis(Config(), 2560, 1440)
        analysis.appearance_reads['upper'] = [(t, 'occupied' if t < 5 else 'empty') for t in range(17)]
        transitions = []
        with patch('backend.pipeline.all_rack_pipeline.verify_wrist_contact', return_value=None):
            diagnostics = analysis.add_appearance_evidence(transitions, 'sample.mkv', 17, lambda: None)
        self.assertEqual(transitions, [])
        self.assertEqual(diagnostics['ambiguousInteractions'], 1)
        frames = [dict(t=t, slotsOccupied=32) for t in range(17)]
        review, = analysis.crossing_review.events(frames, [])
        self.assertEqual((review['kind'], review['suggestedKind'], review['points'], review['confirmed']),
                         ('INCONCLUSIVE', 'TAKE', 0, False))

    def test_return_on_one_position_cannot_fill_a_different_vacancy(self):
        analysis = VideoAnalysis(Config(), 2560, 1440)
        analysis.appearance_reads['upper'] = [(t, 'occupied' if t < 12 else 'empty') for t in range(35)]
        analysis.appearance_reads['lower'] = [(t, 'empty' if t < 20 else 'occupied') for t in range(35)]
        transitions = []
        with patch('backend.pipeline.all_rack_pipeline.verify_wrist_contact', return_value=LOCAL_CONTACT):
            analysis.add_appearance_evidence(transitions, 'sample.mkv', 35, lambda: None)
        frames = [dict(t=t, slotsOccupied=32) for t in range(35)]
        events = score(transitions, frames, analysis.tracks, grace=300)
        self.assertEqual([e['referenceId'] for e in events if e['kind'] in ('TAKE', 'RETURN')], ['upper', 'lower'])
        self.assertEqual(sum(abs(event['points']) for event in events), 0)

    def test_pair_scores_one_linked_return_and_rejects_duplicate_item_evidence(self):
        analysis = VideoAnalysis(Config(), 1680, 1050)
        analysis.appearance_reads['upper-pair'] = [(t, 'occupied' if t < 5 or t >= 18 else 'empty') for t in range(30)]
        transitions = []
        with patch('backend.pipeline.all_rack_pipeline.verify_wrist_contact', return_value=LOCAL_CONTACT):
            analysis.add_appearance_evidence(transitions, 'sample.webm', 30, lambda: None)
        frames = [dict(t=t, slotsOccupied=32) for t in range(30)]
        events = score(transitions, frames, analysis.tracks, grace=300)
        self.assertEqual([(e['kind'], e['points'], e['referencePockets']) for e in events],
                         [('TAKE', 0, 2), ('RETURN', 1, 2)])
        self.assertEqual([e['trackId'] for e in events], [None, None])
        self.assertEqual(analysis.tracks, {})

        position = analysis.appearance['positions'][0]
        left, top, right, bottom = analysis.appearance_view.box(position['box'])
        existing = dict(transition('TAKE', 5, 18, item=4), point=((left + right) / 2, (top + bottom) / 2))
        transitions = [existing]
        with patch('backend.pipeline.all_rack_pipeline.verify_wrist_contact', return_value=LOCAL_CONTACT):
            diagnostics = analysis.add_appearance_evidence(transitions, 'sample.webm', 30, lambda: None)
        self.assertEqual(diagnostics['ambiguousInteractions'], 1)
        self.assertEqual([(e['kind'], e.get('referenceId')) for e in transitions],
                         [('TAKE', None), ('RETURN', 'upper-pair')])
        events = score(transitions, frames, analysis.tracks, grace=300)
        self.assertEqual(sum(abs(event['points']) for event in events), 0)

    def test_rack_departure_after_a_gap_stays_review_only(self):
        rack = np.asarray([(100, 0), (200, 0), (200, 200), (100, 200)], np.float32)
        for contact in (True, False):
            review = RackCrossingReview(rack, 1)
            if contact:
                person = dict(trackId=1, box=(80, 10, 130, 130), weak=False, carrying=False)
                for time in (10, 10.5):
                    review.record_contacts([person], time)
            owner = dict(trackId=1, box=(15, 10, 80, 130), weak=False)
            review.observe_departures([((46, 62, 56, 74), 'dumbbell', .3)], [owner], 12, lambda _p: False)
            review.observe_departures([((32, 62, 42, 74), 'dumbbell', .7)], [owner], 14, lambda _p: False)
            frames = [dict(t=t, slotsOccupied=32) for t in range(15)]
            events = review.events(frames, [])
            if contact:
                event, = events
                self.assertEqual((event['kind'], event['suggestedKind'], event['points']), ('INCONCLUSIVE', 'TAKE', 0))
                self.assertFalse(event['confirmed'])
            else:
                self.assertEqual(events, [])

    def test_projection_establishes_baseline_without_fake_flips(self):
        state = VideoAnalysis(Config(), 2560, 1440)
        state.persistence.samples = 3
        state.slots(None, [], [], [], [], 2, False)
        self.assertTrue(state.projection_initialized)
        self.assertEqual(sum(state.baseline), 0)
        self.assertEqual((state.raw_changes, state.confirmed), (0, 0))

    def test_person_recovery_is_opt_in_with_detail_mode(self):
        self.assertFalse(Config().personRecovery)
        self.assertTrue(Config(personDetail=True).personRecovery)
        self.assertTrue(Config(personRecovery=True).personRecovery)

    def test_person_recovery_merges_same_person_but_retains_neighbor(self):
        weak = ((100, 100, 200, 400), 'person', .26)
        neighbor = ((205, 100, 305, 400), 'person', .8)
        recovered = ((104, 98, 205, 405), 'person', .68)
        merged = merge_person_detections([weak, neighbor], [recovered])
        self.assertEqual(len(merged), 2)
        self.assertEqual(merged[0], recovered)
        self.assertEqual(merged[1], neighbor)

    def test_occluded_rack_crossings_are_review_only(self):
        review = RackCrossingReview(np.asarray(RACK_MAIN, np.float32), 1)
        def weight(x, y, confidence):
            return ((x-10, y-10, x+10, y+10), 'dumbbell', confidence)
        # Observations from the Nov 24 pickup and placement: the carrier is
        # absent from the person detector at the critical crossing.
        review.update([weight(1863, 561, .44)], 1)
        review.update([weight(1818, 555, .67)], 1.33)
        review.update([weight(1655, 581, .40)], 84)
        review.update([weight(1804, 625, .61)], 85)
        review.update([weight(1721, 571, .29)], 86)
        frames = [dict(t=t, slotsOccupied=19) for t in (1, 1.33, 84, 85, 86)]
        events = review.events(frames, [])
        self.assertEqual([(e['suggestedKind'], e['points'], e['confirmed']) for e in events],
                         [('TAKE', 0, False), ('RETURN', 0, False)])
        self.assertTrue(all(e['kind'] == 'INCONCLUSIVE' and e['trackId'] is None for e in events))
        self.assertEqual(event_windows(events[1], events, 100, 300),
                         [dict(start=79, end=94)])

    def test_clip_edge_observation_does_not_score_take(self):
        review = RackCrossingReview(np.asarray(RACK_MAIN, np.float32), 1)
        review.update([((1807, 546, 1827, 566), 'dumbbell', .51)], 1.33)
        event, = review.events([dict(t=0, slotsOccupied=19), dict(t=2, slotsOccupied=19)], [])
        self.assertEqual((event['suggestedKind'], event['points'], event['confirmed']),
                         ('TAKE', 0, False))
        self.assertEqual(event['evidence'], 'clip-start-observation')

        saved_main = np.asarray(camera_calibration()['rackMain'], np.float32)
        review = RackCrossingReview(saved_main, 1)
        people = [dict(trackId=tid, box=(1780, 450, 1900, 640), weak=False) for tid in (3, 7)]
        review.observe_departures([((1807, 546, 1827, 566), 'dumbbell', .51)], people, 1.33, lambda _p: False)
        event, = review.events([dict(t=0, slotsOccupied=19), dict(t=2, slotsOccupied=19)], [])
        self.assertEqual((event['suggestedKind'], event['points'], event['confirmed'], event['trackId']),
                         ('TAKE', 0, False, None))

    def test_empty_time_pauses_and_occupancy_resets(self):
        slot = SlotHistory()
        slot.update('occupied', 0, 1)
        slot.update('occupied', 1, 1)
        for t in range(2, 8):
            slot.update('empty', t, 1)
        for t in range(8, 25):
            self.assertIsNone(slot.update('unknown', t, 1))
        self.assertEqual(slot.state, 'occupied')
        for t in range(25, 30):
            self.assertIsNone(slot.update('empty', t, 1))
        self.assertEqual(slot.update('empty', 30, 1), 2)
        self.assertEqual(slot.state, 'empty')
        slot.state = 'occupied'
        slot.update('empty', 31, 1)
        slot.update('empty', 32, 1)
        slot.update('unknown', 33, 1, seen_occupied=True)
        self.assertIsNone(slot.candidate)

    def test_custom_hold_changes_occupied_transition(self):
        slot = SlotHistory(hold_seconds=3)
        slot.state = 'empty'
        for t in range(3):
            self.assertIsNone(slot.update('occupied', t, 1))
        self.assertEqual(slot.update('occupied', 3, 1), 0)
        self.assertEqual(slot.state, 'occupied')

    def test_custom_grace_changes_expiry(self):
        frames = [dict(t=float(t), slotsOccupied=31, slotObservations=['empty']) for t in range(100)]
        events = score([dict(transition('TAKE', 2, 1, 4, 0), vacancy=0)], frames, {1: {'score': 0}}, 60)
        self.assertEqual([(e['kind'], e['t']) for e in events], [('TAKE', 2), ('MISSING', 62)])
        frames[62]['slotObservations'] = ['unknown']
        events = score([dict(transition('TAKE', 2, 1, 4, 0), vacancy=0)], frames, {1: {'score': 0}}, 60)
        self.assertEqual([(e['kind'], e['points']) for e in events], [('TAKE', 0), ('PENDING', 0)])

    def test_rack_persistence_does_not_confirm_skipped_observations(self):
        rack = RackPersistence(1)
        box = (10, 20, 30, 40)
        detection = (box, 'dumbbell', .9)
        self.assertEqual(rack.update([detection], 0, False), ([], []))
        self.assertEqual(rack.update([detection], 1, True), ([], []))
        self.assertEqual(rack.update([detection], 2, False), ([], []))
        self.assertEqual(rack.update([detection], 3, False), ([], []))
        self.assertEqual(rack.update([detection], 4, False), ([box], []))
        self.assertEqual(rack.update([], 5, False), ([], [box]))
        self.assertEqual(rack.update([], 8, False), ([], []))

    def test_late_return_matches_verified_vacancy(self):
        frames = [dict(t=float(t), slotsOccupied=31, slotObservations=['empty']) for t in range(340)]
        tracks = {1: {'score': 0}, 2: {'score': 0}}
        take = dict(transition('TAKE', 2, 1, 4, 0), vacancy=0, vacancyClosedAt=322)
        release = dict(transition('RETURN', 322, 2, 9, 0), vacancy=0)
        events = score([take, release], frames, tracks, 300)
        self.assertEqual([(e['kind'], e['t'], e['trackId'], e['points']) for e in events],
                         [('TAKE', 2, 1, 0), ('MISSING', 302, 1, -1), ('RETURN', 322, 2, 1)])
        self.assertEqual(events[2]['takeId'], events[0]['takeId'])
        self.assertEqual([tracks[n]['score'] for n in (1,2)], [-1,1])
        self.assertEqual(event_windows(events[2],events,340,300), [dict(start=322,end=332)])
        self.assertEqual(event_windows(events[0],events,340,300),
                         [dict(start=2,end=12),dict(start=322,end=332)])

    def test_return_uses_item_evidence_across_handoff_and_at_deadline(self):
        frames = [dict(t=t, slotsOccupied=31, slotObservations=['empty']) for t in range(100)]
        tracks = {1: {'score': 0}, 2: {'score': 0}}
        take = dict(transition('TAKE', 2, 1, 4, 0), vacancy=0)
        unrelated = transition('TAKE', 3, 2, 9)
        release = transition('RETURN', 62, 2, 4)
        events = score([take, unrelated, release], frames, tracks, 60)
        self.assertEqual([e['points'] for e in events if e['kind'] == 'MISSING'], [])
        returned, = [e for e in events if e['kind'] == 'RETURN']
        self.assertEqual((returned['takeId'], returned['points']), (1, 1))
        self.assertEqual([tracks[n]['score'] for n in (1, 2)], [0, 1])

    def test_unreturned_pickup_penalizes_only_the_taker(self):
        frames = [dict(t=t, slotsOccupied=31, slotObservations=['empty']) for t in range(65)]
        tracks = {7: {'score': 0}, 8: {'score': 0}}
        take = dict(transition('TAKE', 2, 7, 4, 0), vacancy=1)
        events = score([take], frames, tracks, grace=60)
        self.assertEqual([(e['kind'], e['trackId'], e['points']) for e in events],
                         [('TAKE', 7, 0), ('MISSING', 7, -1)])
        self.assertEqual([tracks[n]['score'] for n in (7, 8)], [-1, 0])

    def test_same_person_or_only_expired_take_is_not_matching_evidence(self):
        frames = [dict(t=t, slotsOccupied=32) for t in range(340)]
        tracks = {1: {'score': 0}, 2: {'score': 0}}
        events = score([transition('TAKE', 2, 1, 4, 0), transition('RETURN', 5, 1, 9, 0),
                        transition('RETURN', 322, 2, 8)], frames, tracks, 300)
        self.assertEqual([e['kind'] for e in events], ['TAKE', 'PENDING', 'RETURN', 'RETURN'])
        self.assertTrue(all(e['points'] == 0 for e in events))
        self.assertTrue(all(e['takeId'] is None for e in events if e['kind'] == 'RETURN'))

    def test_conflicting_item_and_vacancy_do_not_get_credit(self):
        frames = [dict(t=t, slotsOccupied=32) for t in range(30)]
        tracks = {1: {'score': 0}, 2: {'score': 0}}
        transitions = [dict(transition('TAKE', 2, 1, 4, 0), vacancy=0),
                       dict(transition('TAKE', 3, 2, 7, 1), vacancy=1),
                       dict(transition('RETURN', 20, 1, 4, 1), vacancy=1)]
        returned, = [e for e in score(transitions, frames, tracks, 300) if e['kind'] == 'RETURN']
        self.assertIsNone(returned['takeId'])
        self.assertEqual(returned['points'], 0)

    def test_open_take_shows_pickup_and_end_of_short_video(self):
        frames = [dict(t=float(t), slotsOccupied=32) for t in range(226)]
        tracks = {1: {'score': 0}}
        events = score([transition('TAKE', 28, 1, 4)], frames, tracks, 300)
        take = next(event for event in events if event['kind'] == 'TAKE')
        self.assertEqual(event_windows(take, events, 226, 300),
                         [dict(start=28,end=38),dict(start=216,end=226)])
        self.assertEqual(tracks[1]['score'], 0)

    def test_unmatched_return_is_review_with_zero_points(self):
        frames = [dict(t=float(t), slotsOccupied=32) for t in range(50)]
        event, = score([transition('RETURN',30,12,5)], frames, {12: {'score': 0}}, 300)
        self.assertEqual(event['points'], 0)
        self.assertIsNone(event['takeId'])
        self.assertFalse(event['scored'])
        self.assertEqual(event_windows(event,[event],50,300), [dict(start=30,end=40)])

    def test_reference_event_clips_include_delayed_confirmation(self):
        box = (100, 100, 120, 120)
        take = dict(kind='TAKE', t=5, takeId=1, confirmedAt=17, referenceBox=box, interactionStart=4)
        release = dict(kind='RETURN', t=25, takeId=1, confirmedAt=38, referenceBox=box, interactionStart=22)
        events = [take, release]
        self.assertEqual(event_windows(release, events, 50, 300), [dict(start=21, end=38)])
        self.assertEqual(event_windows(take, events, 50, 300),
                         [dict(start=3, end=17), dict(start=21, end=38)])

    def test_configurable_rules_and_fixed_calibration(self):
        self.assertEqual(Config().graceSeconds, 300)
        self.assertEqual(Config(graceSeconds=60, holdSeconds=4, rackFull=24, confidence=.5).graceSeconds, 60)
        for kwargs in ({'graceSeconds': 9}, {'graceSeconds': 901}, {'holdSeconds': -1},
                       {'holdSeconds': 61}, {'rackFull': 0}, {'confidence': float('nan')},
                       {'confidence': 1.1}, {'graceSeconds': True}):
            with self.subTest(kwargs=kwargs), self.assertRaises(ValueError):
                Config(**kwargs)
        with self.assertRaises(ValueError):
            Config(slotBoxes=[[.1,.1,.2,.2]]*32)


if __name__ == '__main__':
    unittest.main()
