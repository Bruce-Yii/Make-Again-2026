"""建档时已给出 TA 的称呼:访谈开场用名字,不再重复问“叫什么”。"""
from agent import interview
from conftest import account


def test_named_opening_uses_subject_name(client):
    _, h, _ = account(client, 'named')
    assert client.post('/api/relationship', json={'relationship_type': 'pet', 'subject_name': '豆豆'}, headers=h).status_code == 200
    q = client.post('/api/interview/start', json={'loss_type': 'pet'}, headers=h).json()['question']
    assert q.startswith('先跟我聊聊豆豆吧') and '叫什么' not in q


def test_opening_without_name_keeps_default(client):
    _, h, _ = account(client, 'plain')
    q = client.post('/api/interview/start', json={'loss_type': 'breakup'}, headers=h).json()['question']
    assert q == interview.BREAKUP_DIMENSIONS[0]['question']
