from pathlib import Path
from unittest import TestCase
from unittest.mock import patch

from backend.pipeline.all_rack_pipeline import inference_threads


class InferenceThreadTests(TestCase):
    def test_container_respects_a_cpu_quota_on_its_parent_group(self):
        files = {
            '/proc/self/cgroup': '0::/service/container\n',
            '/sys/fs/cgroup/cpu.max': 'max 100000\n',
            '/sys/fs/cgroup/service/cpu.max': '150000 100000\n',
            '/sys/fs/cgroup/service/container/cpu.max': 'max 100000\n',
        }

        def read(path):
            if str(path) not in files:
                raise FileNotFoundError(path)
            return files[str(path)]

        with patch.object(Path, 'read_text', read), \
             patch('os.sched_getaffinity', return_value=set(range(8)), create=True):
            self.assertEqual(inference_threads.__wrapped__(), 2)

    def test_unrestricted_host_has_a_bounded_worker_count(self):
        with patch.object(Path, 'read_text', side_effect=FileNotFoundError), \
             patch('os.sched_getaffinity', return_value=set(range(16)), create=True):
            self.assertEqual(inference_threads.__wrapped__(), 4)
