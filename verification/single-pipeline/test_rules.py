"""Checks against the Python implementation used for both Lab and batch runs."""
import unittest

from backend.pipeline.all_rack_pipeline import Config, RackPersistence, SlotHistory, event_windows, score


def transition(kind, t, track, item, slot=None):
    return dict(kind=kind, t=t, confirmedAt=t, trackId=track, item=item, slot=slot, crossing=False)


class PipelineRules(unittest.TestCase):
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

    def test_late_return_matches_expired_unknown_slot(self):
        frames = [dict(t=float(t), slotsOccupied=32) for t in range(340)]
        tracks = {1: {'score': 0}, 2: {'score': 0}}
        events = score([transition('TAKE', 2, 1, 4), transition('RETURN', 322, 2, 9)], frames, tracks, 300)
        self.assertEqual([(e['kind'], e['t'], e['trackId'], e['points']) for e in events],
                         [('TAKE', 2, 1, 0), ('MISSING', 302, 1, -1), ('RETURN', 322, 2, 1)])
        self.assertEqual(events[2]['takeId'], events[0]['takeId'])
        self.assertEqual([tracks[n]['score'] for n in (1,2)], [-1,1])
        self.assertEqual(event_windows(events[2],events,340,300), [dict(start=2,end=12),dict(start=317,end=327)])

    def test_unmatched_return_is_review_with_zero_points(self):
        frames = [dict(t=float(t), slotsOccupied=32) for t in range(50)]
        event, = score([transition('RETURN',30,12,5)], frames, {12: {'score': 0}}, 300)
        self.assertEqual(event['points'], 0)
        self.assertIsNone(event['takeId'])
        self.assertFalse(event['scored'])
        self.assertEqual(event_windows(event,[event],50,300), [dict(start=25,end=35)])

    def test_fixed_policy_constants(self):
        self.assertEqual(Config().graceSeconds, 300)
        with self.assertRaises(ValueError):
            Config(graceSeconds=60)
        with self.assertRaises(ValueError):
            Config(slotBoxes=[[.1,.1,.2,.2]]*32)


if __name__ == '__main__':
    unittest.main()
