from concurrent.futures import ThreadPoolExecutor
from threading import Event

import pytest
from sqlalchemy import select

from agent import interview
from conftest import account
from gateway.client import LLMClient
from memory import models as m
from memory.b07_models import Operation
from memory.db import _RawSessionLocal


@pytest.mark.parametrize('blocked_call', ['step', 'bridge'])
def test_slow_interview_answer_allows_other_user_write(client, monkeypatch, blocked_call):
    uid, headers, state = account(client, 'interview-user')
    _, writer_headers, _ = account(client, 'interview-writer')
    start = client.post('/api/interview/start', headers=headers, json={'loss_type': 'pet'})
    assert start.status_code == 200, start.json()
    session_id = start.json()['session_id']
    path = '/api/interview/answer'
    answer = '我以前经常带它去散步'
    request = {'session_id': session_id, 'answer': answer, 'request_id': 'slow-answer'}

    started, release = Event(), Event()
    original_chat = LLMClient.chat
    original_chat_json = LLMClient.chat_json

    def pause(call):
        if call == blocked_call:
            started.set()
            assert release.wait(12)

    def mock_json(self, messages, **kwargs):
        if messages[0]['content'] == interview.STEP_SYSTEM:
            pause('step')
            return {'action': 'next'}, {}
        return original_chat_json(self, messages, **kwargs)

    def mock_chat(self, messages, **kwargs):
        if messages[0]['content'] == interview.BRIDGE_SYSTEM:
            pause('bridge')
            return {'content': '还记得你们一起散步时的哪一幕？'}
        return original_chat(self, messages, **kwargs)

    monkeypatch.setattr(LLMClient, 'chat_json', mock_json)
    monkeypatch.setattr(LLMClient, 'chat', mock_chat)
    with ThreadPoolExecutor(max_workers=2) as pool:
        response = pool.submit(client.post, path, headers=headers, json=request)
        try:
            assert started.wait(3)
            write = pool.submit(client.post, '/api/diary', headers=writer_headers,
                                json={'content': '另一位用户的日记'}).result(timeout=3)
            assert write.status_code == 200, write.json()
            busy = pool.submit(client.post, path, headers=headers,
                               json={**request, 'request_id': 'next-answer'}).result(timeout=3)
            assert busy.status_code == 409 and busy.json()['code'] == 'CONVERSATION_BUSY'
            assert not response.done()
        finally:
            release.set()
        result = response.result(timeout=3)

    assert result.status_code == 200, result.json()
    assert result.json()['action'] == 'next'
    assert client.post(path, headers=headers, json=request).json() == result.json()
    with _RawSessionLocal() as db:
        session = db.get(m.InterviewSession, session_id)
        assert session.state['history'][-2] == {'role': 'user', 'content': answer}
        memory = db.scalars(select(m.MemoryEntry).where(m.MemoryEntry.user_id == uid)).one()
        assert memory.content == answer and memory.companion_id == state['current_companion_id']
        receipt = db.scalars(select(Operation).where(Operation.user_id == uid,
                                                     Operation.request_id == 'slow-answer')).one()
        assert receipt.status == 'completed' and receipt.result == result.json()


@pytest.mark.parametrize('scenario', ['expired', 'recovered', 'superseded'])
def test_expired_interview_answer_cannot_commit_history(client, monkeypatch, scenario):
    from datetime import timedelta

    user_id, headers, _ = account(client, 'expired-interview')
    start = client.post('/api/interview/start', headers=headers, json={'loss_type': 'pet'})
    assert start.status_code == 200
    session_id = start.json()['session_id']
    path = '/api/interview/answer'
    new_answer_finishes_first = scenario == 'superseded'
    expired_answer = '第一条迟到的回答'
    new_answer = '我新的回答'

    started, release = Event(), Event()

    def decide_step(client, loss_type, dims, state, answer, **kwargs):
        if answer == expired_answer:
            started.set()
            assert release.wait(5)
        return {'action': 'followup', 'question': '能再说一点吗？'}

    monkeypatch.setattr(interview, '_decide_step', decide_step)
    with ThreadPoolExecutor(max_workers=1) as pool:
        late = pool.submit(client.post, path, headers=headers, json={
            'session_id': session_id, 'answer': expired_answer, 'request_id': 'expired-answer',
        })
        try:
            assert started.wait(3)
            with _RawSessionLocal() as db:
                receipt = db.scalars(select(Operation).where(
                    Operation.user_id == user_id, Operation.request_id == 'expired-answer',
                )).one()
                assert receipt.status == 'processing'
                receipt.lease_expires_at = m.utcnow() - timedelta(seconds=1)
                db.commit()
            if scenario == 'recovered':
                recovered = client.get('/api/operations/expired-answer', headers=headers)
                assert recovered.json()['status'] == 'failed'
            if new_answer_finishes_first:
                response = client.post(path, headers=headers, json={
                    'session_id': session_id, 'answer': new_answer, 'request_id': 'new-answer',
                })
                assert response.status_code == 200, response.json()
        finally:
            release.set()
        response = late.result(timeout=5)

    assert response.status_code == 409, response.json()
    assert response.json()['code'] == ('REVISION_CONFLICT' if new_answer_finishes_first else 'CONVERSATION_BUSY')
    with _RawSessionLocal() as db:
        session = db.get(m.InterviewSession, session_id)
        assert session.version == (2 if new_answer_finishes_first else 1)
        history = [turn['content'] for turn in session.state['history'] if turn['role'] == 'user']
        assert history == ([new_answer] if new_answer_finishes_first else [])
        memories = list(db.scalars(select(m.MemoryEntry.content).where(m.MemoryEntry.user_id == user_id)))
        assert memories == history
