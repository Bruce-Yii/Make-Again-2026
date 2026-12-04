"""Legacy metadata migration must preserve the dates users already saw."""
import os
from pathlib import Path
import sqlite3
import subprocess
import sys
import pytest


@pytest.mark.parametrize('existing_companion', [False, True])
def test_legacy_backfill_preserves_activity_dates(tmp_path, existing_companion):
    root = Path(__file__).resolve().parents[1]
    path = tmp_path / 'legacy.sqlite3'
    stamp = '2024-01-02 03:04:05.000000'
    with sqlite3.connect(path) as db:
        db.executescript((root / 'tests/fixtures/legacy-schema.sql').read_text())
        def insert(table, values):
            for _, name, kind, required, _, _ in db.execute('PRAGMA table_info(' + table + ')'):
                if required and name not in values:
                    values[name] = '{}' if kind == 'JSON' else 0 if kind in ('BOOLEAN', 'FLOAT', 'INTEGER') else ''
            db.execute('INSERT INTO ' + table + '(' + ','.join(values) + ') VALUES (' + ','.join('?' for _ in values) + ')', tuple(values.values()))
        insert('users', dict(id='legacy', membership='free', created_at=stamp))
        if existing_companion:
            insert('companions', dict(id='original', user_id='legacy', relationship_type='relative',
                                     ending_stage='active', started_at=stamp, created_at=stamp, updated_at=stamp))
        insert('user_states', dict(user_id='legacy', current_companion_id='original' if existing_companion else None,
                                   relationship_type='relative', created_at=stamp, updated_at=stamp))
        insert('portraits', dict(id='portrait', user_id='legacy', kind='user', content='{"original": "kept"}', updated_at=stamp))
        insert('interview_sessions', dict(id='interview', user_id='legacy', status='active',
                                         state='{"original": "kept"}', created_at=stamp, updated_at=stamp))
        db.commit()
    env = dict(os.environ, DATABASE_URL='sqlite:///' + str(path), PYTHONDONTWRITEBYTECODE='1')
    for _ in range(2):
        run = subprocess.run([sys.executable, '-c', 'from memory.db import init_db; init_db()'],
                             cwd=root, env=env, capture_output=True, text=True)
        assert run.returncode == 0, run.stderr
        with sqlite3.connect(path) as db:
            for table in ('user_states', 'portraits', 'interview_sessions'):
                assert db.execute('SELECT updated_at FROM ' + table).fetchone()[0] == stamp
            cid = db.execute('SELECT current_companion_id FROM user_states').fetchone()[0]
            assert cid
            assert db.execute('SELECT companion_id FROM portraits').fetchone()[0] == cid
            assert db.execute('SELECT companion_id FROM interview_sessions').fetchone()[0] == cid
            assert db.execute('SELECT version FROM interview_sessions').fetchone()[0] == 2
            assert db.execute('SELECT content FROM portraits').fetchone()[0] == '{"original": "kept"}'
            assert db.execute('SELECT state FROM interview_sessions').fetchone()[0] == '{"original": "kept"}'
            if existing_companion:
                assert cid == 'original'
                assert db.execute('SELECT updated_at FROM companions').fetchone()[0] == stamp


def test_legacy_b07_reply_author_backfill_is_repeatable(tmp_path):
    root = Path(__file__).resolve().parents[1]
    path = tmp_path / 'legacy-replies.sqlite3'
    with sqlite3.connect(path) as db:
        db.executescript("""
            CREATE TABLE schema_migrations (version TEXT PRIMARY KEY, applied_at TEXT NOT NULL);
            INSERT INTO schema_migrations VALUES ('B07', '2025-01-01');
            CREATE TABLE companions (id VARCHAR(64) PRIMARY KEY, user_id VARCHAR(64),
              started_at DATETIME, archived_at DATETIME);
            INSERT INTO companions VALUES
              ('old', 'author', '2025-01-01', '2025-01-10'),
              ('new', 'author', '2025-01-20', NULL),
              ('ambiguous-a', 'ambiguous', '2025-01-01', NULL),
              ('ambiguous-b', 'ambiguous', '2025-01-01', NULL);
            CREATE TABLE treehole_replies (id VARCHAR(64) PRIMARY KEY, letter_id VARCHAR(64),
              author_user_id VARCHAR(64), content TEXT, status VARCHAR(16), created_at DATETIME, reviewed_at DATETIME);
            INSERT INTO treehole_replies VALUES
              ('post-archive', 'peer', 'author', 'unchanged', 'delivered', '2025-01-12', NULL),
              ('next-journey', 'peer', 'author', 'unchanged', 'delivered', '2025-01-25', NULL),
              ('unattributed', 'peer', 'ambiguous', 'unchanged', 'delivered', '2025-01-25', NULL);
        """)
    env = dict(os.environ, DATABASE_URL='sqlite:///' + str(path), PYTHONDONTWRITEBYTECODE='1')
    for _ in range(2):
        run = subprocess.run([sys.executable, '-c', 'from memory.db import init_db; init_db()'],
                             cwd=root, env=env, capture_output=True, text=True)
        assert run.returncode == 0, run.stderr
    with sqlite3.connect(path) as db:
        assert dict(db.execute('SELECT id, author_companion_id FROM treehole_replies')) == {
            'post-archive': 'old', 'next-journey': 'new', 'unattributed': None,
        }
        assert db.execute('SELECT DISTINCT content FROM treehole_replies').fetchall() == [('unchanged',)]
        assert db.execute("SELECT count(*) FROM schema_migrations WHERE version='reply-author-companion'").fetchone() == (1,)


def test_legacy_order_and_job_rows_survive_additive_column_migration(tmp_path):
    root = Path(__file__).resolve().parents[1]
    path = tmp_path / 'legacy-jobs.sqlite3'
    with sqlite3.connect(path) as db:
        db.executescript("""
            CREATE TABLE durable_jobs (id VARCHAR(64) PRIMARY KEY, status VARCHAR(16));
            INSERT INTO durable_jobs VALUES ('old-job', 'running');
            CREATE TABLE payment_orders (id VARCHAR(32) PRIMARY KEY, status VARCHAR(16));
            INSERT INTO payment_orders VALUES ('old-order', 'processing');
        """)
    env = dict(os.environ, DATABASE_URL='sqlite:///' + str(path), PYTHONDONTWRITEBYTECODE='1')
    run = subprocess.run([sys.executable, '-c', 'from memory.db import init_db; init_db()'],
                         cwd=root, env=env, capture_output=True, text=True)
    assert run.returncode == 0, run.stderr
    with sqlite3.connect(path) as db:
        assert db.execute('SELECT id, status, leased_until, lease_token FROM durable_jobs').fetchone() == (
            'old-job', 'running', None, None,
        )
        assert db.execute('SELECT id, status, reconcile_failures, reconcile_after FROM payment_orders').fetchone() == (
            'old-order', 'processing', 0, None,
        )
