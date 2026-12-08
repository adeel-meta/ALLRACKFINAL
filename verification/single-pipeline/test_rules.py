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

    def test_custom_hold_changes_occupied_transition(self):
        slot = SlotHistory(hold_seconds=3)
        slot.state = 'empty'
        for t in range(3):
            self.assertIsNone(slot.update('occupied', t, 1))
        self.assertEqual(slot.update('occupied', 3, 1), 0)
        self.assertEqual(slot.state, 'occupied')

    def test_custom_grace_changes_expiry(self):
        frames = [dict(t=float(t), slotsOccupied=32) for t in range(100)]
        events = score([transition('TAKE', 2, 1, 4)], frames, {1: {'score': 0}}, 60)
        self.assertEqual([(e['kind'], e['t']) for e in events], [('TAKE', 2), ('MISSING', 62)])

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
        self.assertEqual(event_windows(events[2],events,340,300), [dict(start=322,end=332)])
        self.assertEqual(event_windows(events[0],events,340,300),
                         [dict(start=2,end=12),dict(start=322,end=332)])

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
