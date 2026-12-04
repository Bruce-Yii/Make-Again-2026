from concurrent.futures import ThreadPoolExecutor

import pytest
from sqlalchemy import inspect, select, text

from conftest import account
from memory import models as m
from memory.db import _RawSessionLocal, engine, init_db


def archive_current(client, headers):
    relationship = client.post('/api/relationship', headers=headers, json={'relationship_type': 'pet'})
    assert relationship.status_code == 200, relationship.json()
    state = relationship.json()
    response = client.post('/api/ending/commit', headers=headers, json={
        'ritual': 'kept',
        'companion_id': state['current_companion_id'],
        'expected_revision': state['companion_revision'],
    })
    assert response.status_code == 200, response.json()
    assert response.json()['destination'] == '018'
    return state['current_companion_id']


def test_new_journey_starts_at_002_despite_user_intro_flags(client):
    user_id, headers, original = account(client)
    with _RawSessionLocal() as db:
        db.get(m.Companion, original['current_companion_id']).onboarded_at = m.utcnow()
        db.get(m.UserState, user_id).first_report_status = 'pinned'
        db.commit()
    old_id = archive_current(client, headers)
    response = client.post('/api/companions', headers=headers, json={'previous_companion_id': old_id})
    assert response.status_code == 200, response.json()
    state = response.json()
    assert state['current_companion_id'] != old_id
    assert state['destination'] == '002'
    assert state['interview'] is None

    # A client can still update account-level preferences independently of the journey.
    patched = client.patch('/api/state', headers=headers, json={'home_intro_seen': True})
    assert patched.status_code == 200, patched.json()
    assert patched.json()['destination'] == '002'
    assert client.get('/api/state', headers=headers).json()['destination'] == '002'
    assert client.post(f'/api/onboarding/{user_id}/enter-main', headers=headers).status_code == 400


def test_deleting_last_archive_bootstraps_usable_002_state(client):
    user_id, headers, _ = account(client)
    response = client.patch('/api/state', headers=headers, json={'first_report_status': 'pinned'})
    assert response.status_code == 200, response.json()
    with _RawSessionLocal() as db:
        db.add(m.OnboardingState(user_id=user_id, phase='main'))
        db.commit()
    old_id = archive_current(client, headers)
    deleted = client.delete(f'/api/companions/{old_id}', headers=headers)
    assert deleted.status_code == 200, deleted.json()
    assert deleted.json()['companions'] == []

    with ThreadPoolExecutor(max_workers=2) as pool:
        responses = list(pool.map(lambda _: client.get('/api/state', headers=headers), range(2)))
    for response in responses:
        assert response.status_code == 200, response.json()
    state = responses[0].json()
    assert state == responses[1].json()
    assert state['destination'] == '002'
    assert state['first_report_status'] == 'pinned'
    new_id = state['current_companion_id']
    assert new_id and new_id != old_id
    assert state['chat_session_id']
    assert state['companion_revision'] == 1
    assert state['ending_stage'] == 'active'
    assert state['archived_at'] is None
    assert state['relationship_type'] is None
    assert state['subject_name'] is None
    assert state['interview'] is None
    assert [companion['id'] for companion in state['companions']] == [new_id]

    init_db()
    assert client.get('/api/state', headers=headers).json() == state
    started = client.post('/api/interview/start', headers=headers, json={'loss_type': 'pet'})
    assert started.status_code == 200, started.json()
    assert started.json()['companion_id'] == new_id
    assert client.get('/api/state', headers=headers).json()['destination'] == '003'
    with _RawSessionLocal() as db:
        assert db.get(m.OnboardingState, user_id).phase == 'interview'


@pytest.mark.parametrize('old_flags', [
    {'home_intro_seen': True}, {'board_intro_seen': True}, {'first_report_status': 'pinned'},
])
def test_legacy_current_companion_backfill_preserves_005(client, old_flags):
    user_id, headers, state = account(client)
    companion_id = state['current_companion_id']
    with _RawSessionLocal() as db:
        user_state = db.get(m.UserState, user_id)
        for field, value in old_flags.items():
            setattr(user_state, field, value)
        other = m.Companion(user_id=user_id)
        db.add(other)
        db.commit()
        other_id = other.id
        updated_at = db.get(m.Companion, companion_id).updated_at

    # Recreate a pre-#8b B07 schema with rows written under the former routing rule.
    with engine.begin() as conn:
        if any(column['name'] == 'onboarded_at' for column in inspect(conn).get_columns('companions')):
            conn.execute(text('ALTER TABLE companions DROP COLUMN onboarded_at'))
        conn.execute(text("DELETE FROM schema_migrations WHERE version = 'companion-onboarding'"))

    init_db()
    with _RawSessionLocal() as db:
        companion = db.get(m.Companion, companion_id)
        migrated_at = companion.onboarded_at
        assert migrated_at is not None
        assert companion.updated_at == updated_at
        assert db.get(m.Companion, other_id).onboarded_at is None

    init_db()
    response = client.get('/api/state', headers=headers)
    assert response.status_code == 200, response.json()
    assert response.json()['destination'] == '005'
    with _RawSessionLocal() as db:
        assert db.get(m.Companion, companion_id).onboarded_at == migrated_at


def test_enter_main_requires_completed_current_interview_and_is_idempotent(client):
    user_id, headers, state = account(client)
    current_id = state['current_companion_id']
    start = client.post('/api/interview/start', headers=headers, json={'loss_type': 'pet'})
    assert start.status_code == 200, start.json()
    with _RawSessionLocal() as db:
        other = m.Companion(user_id=user_id, archived_at=m.utcnow())
        db.add(other)
        db.flush()
        db.add(m.InterviewSession(user_id=user_id, companion_id=other.id, status='completed'))
        db.get(m.OnboardingState, user_id).phase = 'report'
        db.commit()

    path = f'/api/onboarding/{user_id}/enter-main'
    response = client.post(path, headers=headers)
    assert response.status_code == 400, response.json()
    assert client.get('/api/state', headers=headers).json()['destination'] == '003'

    with _RawSessionLocal() as db:
        assert db.get(m.Companion, current_id).onboarded_at is None
        db.get(m.InterviewSession, start.json()['session_id']).status = 'completed'
        db.commit()
    assert client.get('/api/state', headers=headers).json()['destination'] == '004'
    response = client.post(path, headers=headers)
    assert response.status_code == 200, response.json()
    assert response.json()['phase'] == 'main'
    assert client.get('/api/state', headers=headers).json()['destination'] == '005'

    with _RawSessionLocal() as db:
        onboarded_at = db.get(m.Companion, current_id).onboarded_at
        assert onboarded_at is not None
    assert client.post(path, headers=headers).status_code == 200
    with _RawSessionLocal() as db:
        onboarded = db.scalars(select(m.Companion).where(m.Companion.onboarded_at.is_not(None))).one()
        assert onboarded.id == current_id
        assert onboarded.onboarded_at == onboarded_at
