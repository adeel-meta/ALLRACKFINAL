"""Credential resets must survive Compose env resolution and stale shell exports."""
import json
import os
from pathlib import Path
import shutil
import subprocess
from tempfile import TemporaryDirectory
import unittest

ROOT = Path(__file__).resolve().parents[2]


@unittest.skipUnless(shutil.which('docker'), 'Docker Compose CLI unavailable')
class OperatorCredentialDeploymentTests(unittest.TestCase):
    def test_first_deploy_requires_chosen_password_and_does_not_rotate_it(self):
        with TemporaryDirectory(prefix='allrack-operator-init-') as folder:
            root = Path(folder)
            deploy = root / 'deploy/cpanel'
            deploy.mkdir(parents=True)
            script = deploy / 'bootstrap-server.sh'
            shutil.copy(ROOT / 'deploy/cpanel/bootstrap-server.sh', script)
            shutil.copy(ROOT / 'docker-compose.yml', root / 'docker-compose.yml')
            missing = subprocess.run(['bash', str(script), 'init', 'chosen@example.test'],
                                     capture_output=True, text=True)
            self.assertEqual(missing.returncode, 2)
            self.assertFalse((root / '.env').exists())
            password = 'Chosen!2026'
            created = subprocess.run(['bash', str(script), 'init', 'chosen@example.test', password],
                                     capture_output=True, text=True, check=True)
            self.assertNotIn(password, created.stdout)
            before = (root / '.env').read_bytes()
            repeated = subprocess.run(['bash', str(script), 'init', 'chosen@example.test', 'different'],
                                      capture_output=True, text=True)
            self.assertNotEqual(repeated.returncode, 0)
            self.assertEqual((root / '.env').read_bytes(), before)
            config = subprocess.run(['docker', 'compose', '-f', str(root / 'docker-compose.yml'),
                                     '--project-directory', str(root), 'config', '--format', 'json'],
                                    capture_output=True, text=True, check=True)
            frontend = json.loads(config.stdout)['services']['frontend']['environment']
            self.assertEqual(frontend['ALLRACK_OPERATOR_PASSWORD'], password)

    def test_reset_uses_file_values_even_if_shell_has_old_credentials(self):
        with TemporaryDirectory(prefix='allrack-operator-test-') as folder:
            root = Path(folder)
            deploy = root / 'deploy/cpanel'
            deploy.mkdir(parents=True)
            shutil.copy(ROOT / 'deploy/cpanel/bootstrap-server.sh', deploy / 'bootstrap-server.sh')
            shutil.copy(ROOT / 'docker-compose.yml', root / 'docker-compose.yml')
            (root / '.env').write_text(
                'POSTGRES_DB=allrack\nPOSTGRES_USER=allrack\nPOSTGRES_PASSWORD=test-db\n'
                'DATABASE_URL=postgresql://allrack:test-db@postgres:5432/allrack\n'
                'ALLRACK_OPERATOR_EMAIL=old@example.test\nALLRACK_OPERATOR_PASSWORD=old\n'
            )
            fake_bin = root / 'fake-bin'
            fake_bin.mkdir()
            fake_docker = fake_bin / 'docker'
            fake_docker.write_text('#!/bin/sh\nexit 1\n')  # skip container recreation in this test
            fake_docker.chmod(0o755)
            email = 'new@example.test'
            password = "new! # who's there"
            env = os.environ.copy()
            env['PATH'] = str(fake_bin) + os.pathsep + env['PATH']
            env.update(ALLRACK_OPERATOR_EMAIL='stale@example.test', ALLRACK_OPERATOR_PASSWORD='stale')
            reset = subprocess.run(['bash', str(deploy / 'bootstrap-server.sh'), 'set-operator', email, password],
                                   env=env, capture_output=True, text=True, check=True)
            self.assertNotIn(password, reset.stdout)
            self.assertEqual((root / '.env').stat().st_mode & 0o777, 0o600)
            env['PATH'] = os.environ['PATH']
            config = subprocess.run(['docker', 'compose', '-f', str(root / 'docker-compose.yml'),
                                     '--project-directory', str(root), 'config', '--format', 'json'],
                                    env=env, capture_output=True, text=True, check=True)
            frontend = json.loads(config.stdout)['services']['frontend']['environment']
            self.assertEqual(frontend['ALLRACK_OPERATOR_EMAIL'], email)
            self.assertEqual(frontend['ALLRACK_OPERATOR_PASSWORD'], password)
            self.assertEqual(frontend['DATABASE_URL'], 'postgresql://allrack:test-db@postgres:5432/allrack')


if __name__ == '__main__':
    unittest.main()
