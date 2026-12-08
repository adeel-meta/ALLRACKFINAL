"""Migration integration checks; requires a disposable allrack_test database."""
import importlib.util
import os
from pathlib import Path
import sqlite3
import tempfile
import unittest
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parents[2]
spec = importlib.util.spec_from_file_location('migration', ROOT / 'scripts/allrack-postgres.py')
migration = importlib.util.module_from_spec(spec)
spec.loader.exec_module(migration)


@unittest.skipUnless(os.environ.get('MIGRATION_TEST_DATABASE_URL'), 'Set disposable MIGRATION_TEST_DATABASE_URL')
class MigrationTests(unittest.TestCase):
    def setUp(self):
        url = os.environ['MIGRATION_TEST_DATABASE_URL']
        if urlsplit(url).path != '/allrack_test':
            self.fail('Refusing to reset a database other than allrack_test')
        os.environ['DATABASE_URL'] = url
        self.env = migration.connection_env()
        migration.psql('DROP SCHEMA IF EXISTS operator_console CASCADE;', self.env)
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.path = Path(self.temp.name) / 'source.db'
        with sqlite3.connect(self.path) as db:
            db.executescript('''
                CREATE TABLE settings (id INTEGER PRIMARY KEY, grace_seconds INTEGER NOT NULL, updated_at INTEGER NOT NULL);
                INSERT INTO settings VALUES (1,120,1796712345678);
                CREATE TABLE members (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, face_enrolled INTEGER NOT NULL);
                INSERT INTO members VALUES (1,'O''Brien · ریک',1),(31,'removed',0);
                DELETE FROM members WHERE id=31;
                CREATE TABLE events (id TEXT PRIMARY KEY, created_at INTEGER NOT NULL, status TEXT NOT NULL, type TEXT NOT NULL, conf REAL, note TEXT);
                INSERT INTO events VALUES ('event-1',1796712345678,'pending','return',0.3333333333333333,NULL);
                CREATE TABLE daily_logs (id INTEGER PRIMARY KEY AUTOINCREMENT);
                CREATE TABLE eval_runs (id INTEGER PRIMARY KEY AUTOINCREMENT, run_key TEXT);
                INSERT INTO eval_runs VALUES(2,'unique');
                CREATE TABLE live_event_batches (request_id TEXT PRIMARY KEY, payload TEXT NOT NULL, ids_json TEXT NOT NULL);
                INSERT INTO live_event_batches VALUES ('req','{"a":1}','["event-1"]');
            ''')

    def stage(self):
        sql, counts = migration.snapshot(self.path)
        migration.psql(sql, self.env)
        return counts

    def test_round_trip_backup_and_deleted_identity_high_water(self):
        backup = migration.backup(self.path)
        self.assertEqual(backup.stat().st_mode & 0o777, 0o600)
        self.assertEqual(self.stage()['members'], 1)
        migration.verify(backup, self.env)
        self.assertEqual(migration.psql("SELECT nextval(pg_get_serial_sequence('operator_console.members','id'));", self.env), '32')
        with sqlite3.connect(self.path) as db:
            self.assertEqual(db.execute('SELECT grace_seconds FROM settings').fetchone()[0], 120)

    def test_duplicate_key_rolls_back_whole_migration(self):
        with sqlite3.connect(self.path) as db:
            db.execute("INSERT INTO eval_runs VALUES (3,'unique')")
        with self.assertRaises(RuntimeError):
            self.stage()
        self.assertEqual(migration.psql("SELECT count(*) FROM pg_namespace WHERE nspname='operator_console';", self.env), '0')

    def test_verification_rejects_changed_or_extra_rows(self):
        self.stage()
        migration.psql('UPDATE operator_console.settings SET grace_seconds=300;', self.env)
        with self.assertRaises(RuntimeError):
            migration.verify(self.path, self.env)
        migration.psql("UPDATE operator_console.settings SET grace_seconds=120; INSERT INTO operator_console.members VALUES (32,'extra',0);", self.env)
        with self.assertRaises(RuntimeError):
            migration.verify(self.path, self.env)


if __name__ == '__main__':
    unittest.main()
