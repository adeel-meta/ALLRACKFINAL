"""Member attribution across track lifetimes and scoring roles."""
import unittest

import numpy as np

from backend.pipeline.member_recognition import MemberRecognition, best_member, gallery_files


class MemberRecognitionRules(unittest.TestCase):
    def test_close_alternative_does_not_pick_a_member(self):
        query = np.array([1., 0.])
        self.assertEqual(best_member(query, {21: np.array([[.80, .60]]), 22: np.array([[.60, .80]])}), 21)
        self.assertIsNone(best_member(query, {21: np.array([[.80, .60]]), 22: np.array([[.75, .66]])}))
        self.assertIsNone(best_member(query, {21: np.array([[.49, .87]])}))

    def test_separate_visits_use_one_member_and_missing_uses_the_taker(self):
        recognition = MemberRecognition({})
        recognition.votes[22] = [(27, 21), (29, 21), (31, 21), (301, 99)]
        recognition.votes[147] = [(3627, 21), (3629, 21), (3631, 21)]
        recognition.votes[150] = [(3627, 33), (3628, 33), (3629, 21)]
        events = [
            dict(kind='TAKE', t=31, trackId=22, takeId=1, points=0),
            dict(kind='MISSING', t=331, trackId=22, takeId=1, points=-1),
            dict(kind='RETURN', t=3631, trackId=147, takeId=1, points=1),
            dict(kind='RETURN', t=3631, trackId=150, takeId=2, points=0),
        ]
        recognition.suggest(events)
        self.assertEqual([e.get('suggestedMemberId') for e in events], [21, 21, 21, None])
        self.assertEqual([e['points'] for e in events], [0, -1, 1, 0])
        recognition.votes[147] = [(3629, 21), (3630, 21)]
        unresolved = dict(kind='RETURN', t=3631, trackId=147, takeId=1)
        recognition.suggest([unresolved])
        self.assertNotIn('suggestedMemberId', unresolved)

    def test_gallery_rejects_paths_and_duplicate_ids(self):
        front = 'front-00000000-0000-0000-0000-000000000001.jpg'
        self.assertEqual(gallery_files([{'id': 21, 'files': [front]}]), {21: [front]})
        with self.assertRaises(ValueError):
            gallery_files([{'id': 21, 'files': ['../' + front]}])
        with self.assertRaises(ValueError):
            gallery_files([{'id': 21, 'files': [front]}] * 2)
