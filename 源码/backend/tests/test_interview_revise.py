"""报告页“改一改”：带补充重新生成报告；别人的访谈改不了；开场返回当前维度。"""
from conftest import account


def test_start_returns_dimension_key(client):
    _, h, _ = account(client, 'dim')
    body = client.post('/api/interview/start', json={'loss_type': 'pet'}, headers=h).json()
    assert body['dimension_key'] == 'object' and body['progress']['total'] >= 5


def test_revise_regenerates_report(client, monkeypatch):
    from agent import interview
    seen = {}
    def fake_build(client_, loss_type, history, subject_name=None):
        seen['last'] = history[-1]['content']
        return {'title': '关于豆豆，我记住的', 'keywords': ['晒太阳'], 'summary': '它喜欢晒太阳。', 'quote': ''}
    monkeypatch.setattr(interview, '_build_report_parsed', fake_build)
    _, h, _ = account(client, 'rev')
    sid = client.post('/api/interview/start', json={'loss_type': 'pet'}, headers=h).json()['session_id']
    r = client.post(f'/api/interview/{sid}/revise', json={'supplement': '其实它更喜欢晒太阳'}, headers=h)
    assert r.status_code == 200, r.text
    assert r.json()['report']['title'] == '关于豆豆，我记住的'
    assert seen['last'] == '[补充] 其实它更喜欢晒太阳'


def test_revise_rejects_other_users_session(client):
    _, h1, _ = account(client, 'owner')
    _, h2, _ = account(client, 'intruder')
    sid = client.post('/api/interview/start', json={'loss_type': 'pet'}, headers=h1).json()['session_id']
    assert client.post(f'/api/interview/{sid}/revise', json={'supplement': '改一下'}, headers=h2).status_code == 404
    assert client.post('/api/interview/nope/revise', json={'supplement': '改一下'}, headers=h2).status_code == 404


def test_suggestions_answer_the_current_question(client, monkeypatch):
    from gateway.client import LLMClient
    seen = {}
    def fake_chat_json(self, messages, **kw):
        seen['prompt'] = messages[-1]['content']
        return {'suggestions': ['我们是高中同学', '坐我前桌', '“不想说”', '我们是高中同学']}, {}
    monkeypatch.setattr(LLMClient, 'chat_json', fake_chat_json)
    _, h, _ = account(client, 'sug')
    sid = client.post('/api/interview/start', json={'loss_type': 'breakup'}, headers=h).json()['session_id']
    r = client.post(f'/api/interview/{sid}/suggestions', json={}, headers=h)
    assert r.status_code == 200, r.text
    assert r.json()['suggestions'] == ['我们是高中同学', '坐我前桌']
    assert '最新的问题' in seen['prompt']


def test_suggestions_rejects_other_users_session(client):
    _, h1, _ = account(client, 'sowner')
    _, h2, _ = account(client, 'sintruder')
    sid = client.post('/api/interview/start', json={'loss_type': 'pet'}, headers=h1).json()['session_id']
    assert client.post(f'/api/interview/{sid}/suggestions', json={}, headers=h2).status_code == 404
