from conftest import account
from memory import models as m
from memory.db import _RawSessionLocal


def test_initial_report_returns_all_statuses_with_200_and_empty_pending_payload(client):
    user_id, headers, state = account(client)
    companion_id = state['current_companion_id']
    path = f'/api/initial-report/{user_id}'

    def expect(status):
        response = client.get(path, headers=headers, params={'companion_id': companion_id})
        assert response.status_code == 200
        assert response.json()['status'] == status
        assert response.json()['report_ready'] == (status == 'ready')
        if status != 'ready':
            assert not response.json().get('summary')
        return response.json()

    expect('none')
    start = client.post('/api/interview/start', headers=headers, json={'loss_type': 'pet'})
    assert start.status_code == 200
    sid = start.json()['session_id']
    expect('none')
    with _RawSessionLocal() as db:
        session = db.get(m.InterviewSession, sid)
        session.status = 'completed'
        session.state = {**session.state, 'done': True, 'generating': True}
        db.commit()
    expect('generating')
    with _RawSessionLocal() as db:
        session = db.get(m.InterviewSession, sid)
        session.state = {**session.state, 'generating': False, 'report_failed': True}
        db.commit()
    expect('failed')
    with _RawSessionLocal() as db:
        db.add(m.Report(user_id=user_id, companion_id=companion_id, kind='initial',
                        content={'title': '报告', 'summary': '报告正文'}))
        db.commit()
    assert expect('ready')['summary'] == '报告正文'
