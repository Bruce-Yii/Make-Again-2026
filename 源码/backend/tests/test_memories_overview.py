"""回忆页：故事只取关于 TA 的具体回忆并去重，按周给心情小结；只看自己的数据。"""
from conftest import account


def test_story_and_weeks(client):
    from memory import store
    from memory.db import SessionLocal
    uid, h, _ = account(client, 'mem')
    client.post('/api/relationship', json={'relationship_type': 'pet'}, headers=h)
    with SessionLocal() as db:
        c = store.get_current_companion(db, uid)
        for facts, score in [([{'kind': 'memory', 'fact': '它每天傍晚在门口等我'}, {'kind': 'user', 'fact': '用户最近睡不好'}], 40),
                             ([{'kind': 'memory', 'fact': '它每天傍晚在门口等我'}, {'kind': 'object', 'fact': '豆豆是一只很黏人的小狗'}], 60)]:
            e = store.add_memory(db, uid, type='chat', content='x', summary='x', facts=facts, emotion={'score': score}, importance=5.0)
            e.companion_id = c.id
        db.commit()
    body = client.get(f'/api/memories/{uid}', headers=h).json()
    texts = [s['text'] for s in body['story']]
    assert sorted(texts) == ['它每天傍晚在门口等我', '豆豆是一只很黏人的小狗']
    assert body['weeks'][0]['count'] == 2 and body['weeks'][0]['score'] == 50


def test_memories_owner_only(client):
    uid, _, _ = account(client, 'memowner')
    _, h2, _ = account(client, 'memother')
    assert client.get(f'/api/memories/{uid}', headers=h2).status_code == 403
