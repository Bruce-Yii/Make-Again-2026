from datetime import timedelta
from threading import Event

from sqlalchemy import select

import admin_cli
from conftest import account
from memory import jobs, models as m
from memory.b07_models import Job
from memory.db import _RawSessionLocal, SessionLocal


def report_job(client, headers, user_id, companion_id):
    response = client.post('/api/interview/start', headers=headers, json={'loss_type': 'pet'})
    assert response.status_code == 200
    session_id = response.json()['session_id']
    with _RawSessionLocal() as db:
        interview = db.get(m.InterviewSession, session_id)
        interview.status = 'completed'
        interview.state = {**interview.state, 'done': True, 'generating': True}
        job = Job(kind='report', user_id=user_id, companion_id=companion_id,
                  dedupe_key='report:' + session_id, status='running', attempts=1,
                  leased_until=m.utcnow() - timedelta(seconds=1), lease_token='expired',
                  payload={'session_id': session_id, 'loss_type': 'pet', 'history': []})
        db.add(job)
        db.commit()
        return job.id


def test_worker_reclaims_expired_report_without_resending_message(client, monkeypatch):
    user_id, headers, state = account(client)
    companion_id = state['current_companion_id']
    report_id = report_job(client, headers, user_id, companion_id)
    with _RawSessionLocal() as db:
        message = Job(kind='message', user_id=user_id, dedupe_key='expired-message',
                      status='running', attempts=1, updated_at=m.utcnow() - timedelta(minutes=6))
        db.add(message)
        db.commit()
        message_id = message.id
    generated = []
    monkeypatch.setattr('agent.async_report._do_report', lambda *args: generated.append(args[1]))
    sent = []
    monkeypatch.setattr('gateway.messages.send_message', lambda *args: sent.append(args))
    assert admin_cli.run_one() and admin_cli.run_one() and not admin_cli.run_one()
    with _RawSessionLocal() as db:
        report = db.get(Job, report_id)
        assert report.status == 'completed' and report.attempts == 2
        assert report.lease_token is None and report.leased_until is None
        assert generated == [report.payload['session_id']]
        message = db.get(Job, message_id)
        assert message.status == 'unknown' and message.error_code == 'WORKER_INTERRUPTED'
        assert message.attempts == 1 and not sent


def test_report_retry_requeues_an_expired_running_job(client):
    user_id, headers, state = account(client)
    job_id = report_job(client, headers, user_id, state['current_companion_id'])
    route = f'/api/initial-report/{user_id}/retry'
    with _RawSessionLocal() as db:
        job = db.get(Job, job_id)
        job.leased_until = m.utcnow() + timedelta(minutes=5)
        db.commit()
    assert client.post(route, headers=headers, json={'request_id': 'still-running'}).json()['status'] == 'generating'
    with _RawSessionLocal() as db:
        job = db.get(Job, job_id)
        assert job.status == 'running' and job.lease_token == 'expired'
        job.leased_until = m.utcnow() - timedelta(seconds=1)
        db.commit()
    result = client.post(route, headers=headers, json={'request_id': 'requeue-expired'})
    assert result.status_code == 200 and result.json()['status'] == 'generating'
    with _RawSessionLocal() as db:
        job = db.get(Job, job_id)
        assert job.status == 'pending' and job.attempts == 0 and job.due_at <= m.utcnow()
        assert job.lease_token is None and job.leased_until is None


def test_worker_renewal_prevents_a_second_consumer_from_taking_a_live_job(client, monkeypatch):
    user_id, headers, state = account(client)
    job_id = report_job(client, headers, user_id, state['current_companion_id'])
    monkeypatch.setattr(jobs, 'HEARTBEAT_SECONDS', 0.01)
    captured, renewed = Event(), Event()
    original_commit = jobs._RawSessionLocal.class_.commit

    def observe_commit(db):
        from threading import current_thread

        heartbeat = current_thread().name == 'job-lease'
        if heartbeat:
            assert captured.wait(3)
        original_commit(db)
        if heartbeat:
            renewed.set()

    def slow_report(*args):
        with _RawSessionLocal() as db:
            claim_until = db.get(Job, job_id).leased_until
        captured.set()
        assert renewed.wait(3)
        with _RawSessionLocal() as db:
            assert db.get(Job, job_id).leased_until > claim_until
        assert not admin_cli.run_one()

    monkeypatch.setattr(jobs._RawSessionLocal.class_, 'commit', observe_commit)
    monkeypatch.setattr('agent.async_report._do_report', slow_report)
    assert admin_cli.run_one()
    with _RawSessionLocal() as db:
        assert db.get(Job, job_id).status == 'completed'


def test_worker_discard_late_writes_after_claim_replaced(client, monkeypatch):
    user_id, headers, state = account(client)
    job_id = report_job(client, headers, user_id, state['current_companion_id'])
    executions = []

    def generate(*args):
        executions.append(args[1])
        if len(executions) == 1:
            with _RawSessionLocal() as db:
                db.get(Job, job_id).leased_until = m.utcnow() - timedelta(seconds=1)
                db.commit()
            assert admin_cli.run_one()
            SessionLocal().add(m.MemoryEntry(user_id=user_id, content='late result'))
            SessionLocal().flush()
        else:
            SessionLocal().add(m.MemoryEntry(user_id=user_id, content='current result'))

    monkeypatch.setattr('agent.async_report._do_report', generate)
    assert admin_cli.run_one() and not admin_cli.run_one()
    with _RawSessionLocal() as db:
        job = db.get(Job, job_id)
        assert job.status == 'completed' and job.attempts == 3
        assert list(db.scalars(select(m.MemoryEntry.content))) == ['current result']
