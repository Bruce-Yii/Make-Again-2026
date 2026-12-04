"""付费模型与免费模型的切换：用户开关、全站每日上限、用量累加。"""
import pytest

from config import Settings
from conftest import account
from gateway import client as gw
from memory.db import _RawSessionLocal
from memory.scope import current_db


class FakeHTTP:
    def __init__(self):
        self.calls = []

    def post(self, url, headers, json):
        self.calls.append((url, headers["Authorization"], json))
        import httpx
        return httpx.Response(200, json={"choices": [{"message": {"content": " 好 "}}],
                                         "usage": {"total_tokens": 300}})


def make(free_key="free-key", limit=1000):
    s = Settings(mock_llm=False, llm_api_key="paid-key", llm_base_url="https://paid.example/v1",
                 llm_fast_model="paid-fast", free_llm_api_key=free_key,
                 free_llm_base_url="https://free.example/v4", free_llm_model="free-m",
                 paid_llm_daily_tokens=limit)
    c = gw.LLMClient(settings=s)
    c._client = FakeHTTP()
    return c


@pytest.fixture
def as_user():
    """模拟请求上下文：会话上标着当前用户。"""
    tokens = []

    def enter(user_id):
        db = _RawSessionLocal()
        db.info["user_id"] = user_id
        tokens.append((db, current_db.set(db)))
    yield enter
    for db, tok in tokens:
        current_db.reset(tok)
        db.commit()
        db.close()


def used():
    return gw.paid_tokens(gw._today())


@pytest.fixture(autouse=True)
def fresh_usage():
    with gw.closing(gw._usage_db()) as conn, conn:
        conn.execute("DELETE FROM daily")


def test_paid_by_default_and_counts_usage():
    c = make()
    assert c.chat([{"role": "user", "content": "hi"}], model="paid-fast")["content"] == "好"
    url, auth, body = c._client.calls[-1]
    assert url.startswith("https://paid.example") and auth == "Bearer paid-key"
    assert body["model"] == "paid-fast" and body["thinking"] == {"type": "disabled"}
    c.chat([{"role": "user", "content": "hi"}])
    assert "thinking" not in c._client.calls[-1][2]
    assert used() == 600


def test_over_daily_limit_switches_everyone_to_free():
    c = make(limit=500)
    c.chat([{"role": "user", "content": "a"}])
    c.chat([{"role": "user", "content": "b"}])  # 300 → 600,已超
    c.chat([{"role": "user", "content": "c"}], model="paid-fast")
    url, auth, body = c._client.calls[-1]
    assert url.startswith("https://free.example") and auth == "Bearer free-key"
    assert body["model"] == "free-m" and body["thinking"] == {"type": "disabled"}
    assert used() == 600  # 免费调用不计入付费用量


def test_usage_survives_business_rollback(as_user):
    as_user("nobody")
    make().chat([{"role": "user", "content": "a"}])
    from memory.scope import current_db
    current_db.get().rollback()
    assert used() == 300


def test_without_free_key_always_paid():
    c = make(free_key="", limit=1)
    c.chat([{"role": "user", "content": "a"}])
    c.chat([{"role": "user", "content": "b"}])
    assert all(u.startswith("https://paid.example") for u, _, _ in c._client.calls)


def test_user_switch_via_state(client, as_user):
    u, h, s = account(client)
    assert s["free_model"] is False and s["free_model_available"] is False
    r = client.patch("/api/state", headers=h, json={"free_model": True})
    assert r.status_code == 200 and r.json()["free_model"] is True
    as_user(u)
    c = make()
    c.chat([{"role": "user", "content": "a"}])
    assert c._client.calls[-1][0].startswith("https://free.example")
    assert client.patch("/api/state", headers=h, json={"free_model": False}).json()["free_model"] is False
