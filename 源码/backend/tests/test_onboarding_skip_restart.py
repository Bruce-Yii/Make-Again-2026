"""新手引导：可以跳过访谈直接进入陪伴；未进入陪伴前可以重新开始。"""
from conftest import account


def _state(client, h):
    return client.get('/api/state', headers=h).json()


def test_skip_enters_main_without_interview(client):
    uid, h, _ = account(client, 'skipper')
    assert _state(client, h)['destination'] == '002'
    r = client.post(f'/api/onboarding/{uid}/skip', json={}, headers=h)
    assert r.status_code == 200, r.text
    assert _state(client, h)['destination'] == '005'
    # 幂等
    assert client.post(f'/api/onboarding/{uid}/skip', json={}, headers=h).status_code == 200


def test_restart_clears_unfinished_interview(client):
    uid, h, _ = account(client, 'restarter')
    client.post('/api/relationship', json={'relationship_type': 'pet'}, headers=h)
    client.patch('/api/state', json={'subject_name': '豆豆'}, headers=h)
    client.post('/api/interview/start', json={'loss_type': 'pet'}, headers=h)
    assert _state(client, h)['destination'] == '003'
    r = client.post(f'/api/onboarding/{uid}/restart', json={}, headers=h)
    assert r.status_code == 200, r.text
    s = _state(client, h)
    assert s['destination'] == '002' and s['interview'] is None
    assert s['subject_name'] is None and s['relationship_type'] is None


def test_restart_refused_after_entering_main(client):
    uid, h, _ = account(client, 'entered')
    client.post(f'/api/onboarding/{uid}/skip', json={}, headers=h)
    assert client.post(f'/api/onboarding/{uid}/restart', json={}, headers=h).status_code == 409


def test_cannot_skip_for_another_user(client):
    uid, _, _ = account(client, 'victim')
    _, h2, _ = account(client, 'other')
    assert client.post(f'/api/onboarding/{uid}/skip', json={}, headers=h2).status_code == 403
