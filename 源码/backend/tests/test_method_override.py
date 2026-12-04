"""微信小程序不能发 PATCH:POST + X-HTTP-Method-Override 应等价于 PATCH。"""
from conftest import account


def test_post_with_override_acts_as_patch(client):
    _, h, _ = account(client, 'override')
    r = client.post('/api/account', json={'nickname': '小岚'}, headers={**h, 'X-HTTP-Method-Override': 'PATCH'})
    assert r.status_code == 200 and r.json()['nickname'] == '小岚'
    assert client.get('/api/state', headers=h).json()['nickname'] == '小岚'


def test_override_cannot_turn_post_into_get(client):
    _, h, _ = account(client, 'override2')
    r = client.post('/api/account', json={'nickname': 'x'}, headers={**h, 'X-HTTP-Method-Override': 'GET'})
    assert r.status_code == 405
