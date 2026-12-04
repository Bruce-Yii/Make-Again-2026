from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta
from hashlib import sha256
from io import BytesIO
from threading import Event
from unittest.mock import Mock
from uuid import uuid4

import pytest
from PIL import Image
from sqlalchemy import or_, select, text

from admin_cli import run_one
from config import Settings, get_settings
from conftest import account
from gateway.client import LLMClient
from gateway.storage import ObjectStore, StorageError
from memory import models as m
from memory.b07_models import (
    ActivationBatch, ActivationCode, Audit, CommunityBlock, CommunityReport, Job, MessageReceipt, Operation, Order,
)
from memory.db import Base, _RawSessionLocal, init_db


def archive(client, headers, state, ritual="kept", request_id=None):
    return client.post("/api/ending/commit", headers=headers, json={
        "ritual": ritual,
        "companion_id": state["current_companion_id"],
        "expected_revision": state["companion_revision"],
        "request_id": request_id or "archive-" + state["current_companion_id"],
    })


def set_relationship(client, headers):
    response = client.post("/api/relationship", headers=headers, json={"relationship_type": "pet"})
    assert response.status_code == 200, response.json()
    return response.json()


@pytest.mark.parametrize(("method", "body", "model"), [
    ("chat", {"message": "今天想聊聊"}, m.ChatMessage),
    ("todo", {"content": "散步"}, m.TodoItem),
])
def test_archived_current_rejects_writes(client, method, body, model):
    user_id, headers, _ = account(client)
    state = set_relationship(client, headers)
    assert archive(client, headers, state, ritual="skipped").status_code == 200

    response = client.post(f"/api/{method}", headers=headers, json={**body, "request_id": "archived-write"})
    assert response.status_code == 409
    assert response.json()["code"] == "COMPANION_ARCHIVED"
    receipt = client.get("/api/operations/archived-write", headers=headers).json()
    assert receipt["status"] == "failed"
    with _RawSessionLocal() as db:
        assert db.scalar(select(model.id).where(model.user_id == user_id)) is None


def test_kept_and_retention_in_state_and_companion_list(client, monkeypatch):
    assert Settings(_env_file=None).archive_free_days == 30
    monkeypatch.setenv("ARCHIVE_FREE_DAYS", "45")
    monkeypatch.setattr(get_settings(), "archive_free_days", Settings(_env_file=None).archive_free_days)
    _, headers, _ = account(client)
    state = set_relationship(client, headers)
    assert state["companions"][0]["keep_until"] is None
    invalid = archive(client, headers, state, ritual="invalid")
    assert invalid.status_code == 422
    assert "dissolved / buried / skipped / kept" in invalid.json()["message"]
    response = archive(client, headers, state, request_id="keep-archive")
    assert response.status_code == 200, response.json()
    assert response.json()["ending_ritual"] == "kept"
    archived = response.json()["companions"][0]
    assert datetime.fromisoformat(archived["keep_until"]) - datetime.fromisoformat(archived["archived_at"]) == timedelta(days=45)
    assert archived["keep_until"].endswith("Z")

    assert client.get("/api/state", headers=headers).json()["companions"] == [archived]
    assert client.get("/api/companions", headers=headers).json()["companions"] == [archived]
    with _RawSessionLocal() as db:
        assert db.get(m.Companion, archived["id"]).ending_ritual == "kept"


def seed_companion_content(db, user_id, companion_id):
    storage = ObjectStore()
    photo, original, cutout = (
        storage.upload(f"{uuid4().hex}-{name}.png", b"test-media", prefix="test-delete")
        for name in ("photo", "original", "cutout")
    )
    scoped = {"user_id": user_id, "companion_id": companion_id}
    letter = m.TreeholeLetter(author_user_id=user_id, companion_id=companion_id, content="letter")
    db.add_all([
        letter,
        m.Portrait(**scoped, kind="user"),
        m.MemoryEntry(**scoped, content="memory"),
        m.ChatMessage(**scoped, role="user", content="chat"),
        m.DailyChatSummary(**scoped, date_key="2026-11-01", summary="summary"),
        m.EmotionNode(**scoped, trigger="rain", emotion="sad"),
        m.InterviewSession(**scoped),
        m.NudgeLog(**scoped, rule_key="test", date_key="2026-11-01"),
        m.DailyPick(**scoped, date_key="2026-11-01", theme_key="test", theme_title="Test", opening="opening"),
        m.TreeholeSeen(**scoped, kind="write"),
        m.StateSnapshot(**scoped, date_key="2026-11-01"),
        m.ItemMemory(**scoped, item_name="item", intent="keep", description="", original_key=original, cutout_key=cutout),
        m.PhotoMemory(**scoped, title="photo", description="", photo_key=photo),
        m.TodoItem(**scoped, content="todo"),
        m.Report(**scoped),
        m.WeeklyReport(**scoped, week_key="2026-W44"),
        m.DiaryNote(**scoped, content="diary"),
        m.EchoEntry(**scoped, content="echo"),
        Job(**scoped, kind="memory", dedupe_key=f"seed:{user_id}:{companion_id}"),
        Operation(**scoped, request_id=f"seed:{companion_id}", fingerprint="test", endpoint="/api/chat"),
    ])
    db.flush()
    return letter.id, [storage.presigned_url(key) for key in (photo, original, cutout)]


def delete_with_id(client, path, headers, request_id):
    return client.request("DELETE", path, headers=headers, json={"request_id": request_id})


def test_delete_noncurrent_archive_cleans_all_scoped_rows_and_media(client):
    user_id, headers, _ = account(client)
    peer, peer_headers, _ = account(client, "peer")
    state = set_relationship(client, headers)
    assert archive(client, headers, state).status_code == 200
    archived_id = state["current_companion_id"]
    current = client.post("/api/companions", headers=headers, json={"relationship_type": "pet"}).json()
    current_id = current["current_companion_id"]
    path = f"/api/companions/{archived_id}"

    assert client.delete(path).status_code == 401
    for denied in (client.delete(path, headers=peer_headers), client.delete("/api/companions/missing", headers=headers)):
        assert denied.status_code == 404 and denied.json()["code"] == "NOT_FOUND"
    active = client.delete(f"/api/companions/{current_id}", headers=headers)
    assert active.status_code == 409 and active.json()["code"] == "COMPANION_NOT_ARCHIVED"

    with _RawSessionLocal() as db:
        letter_id, deleted_urls = seed_companion_content(db, user_id, archived_id)
        _, retained_urls = seed_companion_content(db, user_id, current_id)
        reply = m.TreeholeReply(letter_id=letter_id, author_user_id=peer, content="reply")
        db.add(reply)
        db.flush()
        db.add(CommunityReport(user_id=peer, letter_id=letter_id, reply_id=reply.id, reason="reason"))
        db.commit()
        reply_id = reply.id

    assert all(client.get(url).status_code == 200 for url in deleted_urls + retained_urls)
    result = delete_with_id(client, path, headers, "delete-archive")
    assert result.status_code == 200, result.json()
    assert result.json()["current_companion_id"] == current_id
    assert result.json()["companions"] == client.get("/api/companions", headers=headers).json()["companions"]
    assert [entry["id"] for entry in result.json()["companions"]] == [current_id]
    assert delete_with_id(client, path, headers, "delete-archive").json() == result.json()
    assert client.delete(path, headers=headers).status_code == 404
    with _RawSessionLocal() as db:
        for table in Base.metadata.sorted_tables:
            if "companion_id" in table.c:
                assert db.scalar(select(table.c.id).where(table.c.companion_id == archived_id)) is None, table.name
                assert db.scalar(select(table.c.id).where(table.c.companion_id == current_id).limit(1)) is not None, table.name
        assert db.get(m.Companion, archived_id) is None
        assert db.get(m.TreeholeReply, reply_id) is None
        assert db.scalar(select(CommunityReport.id).where(CommunityReport.letter_id == letter_id)) is None
    while run_one():
        pass
    assert all(client.get(url).status_code == 404 for url in deleted_urls)
    assert all(client.get(url).status_code == 200 for url in retained_urls)


def test_delete_current_archive_falls_back_to_latest_then_none(client):
    user_id, headers, _ = account(client)
    current = set_relationship(client, headers)
    assert archive(client, headers, current).status_code == 200
    with _RawSessionLocal() as db:
        older = m.Companion(user_id=user_id, started_at=m.utcnow() - timedelta(days=2), archived_at=m.utcnow())
        newer = m.Companion(user_id=user_id, started_at=m.utcnow() - timedelta(days=1), archived_at=m.utcnow())
        state = db.get(m.UserState, user_id)
        state.ending_stage = "complete"
        state.ending_ritual = "buried"
        state.archived_at = m.utcnow()
        state.subject_name = "Legacy"
        db.add_all([older, newer])
        db.commit()

    for deleted, expected in [(current["current_companion_id"], newer.id), (newer.id, older.id), (older.id, None)]:
        response = client.delete(f"/api/companions/{deleted}", headers=headers)
        assert response.status_code == 200, response.json()
        assert response.json()["current_companion_id"] == expected
    assert response.json()["companions"] == []
    assert response.json()["archived_at"] is None
    init_db()
    with _RawSessionLocal() as db:
        assert db.get(m.UserState, user_id).current_companion_id is None
    assert client.get("/api/companions", headers=headers).json() == {"companions": []}


def test_delete_account_removes_rows_media_and_all_sessions(client):
    user_id, headers, state = account(client)
    peer, peer_headers, peer_state = account(client, "peer")
    login = client.post("/api/auth/login", json={"username": "tester", "password": "secure-test-password"})
    second_headers = {"Authorization": "Bearer " + login.json()["token"]}
    with _RawSessionLocal() as db:
        _, deleted_urls = seed_companion_content(db, user_id, state["current_companion_id"])
        _, unscoped_urls = seed_companion_content(db, user_id, None)
        peer_letter, retained_urls = seed_companion_content(db, peer, peer_state["current_companion_id"])
        reply = m.TreeholeReply(author_user_id=user_id, letter_id=peer_letter, content="delete my reply")
        batch = ActivationBatch(name="test", expires_at=m.utcnow() + timedelta(days=1), duration_days=7)
        db.add_all([reply, batch])
        db.flush()
        db.add_all([
            m.FeedbackEntry(user_id=user_id, content="feedback"),
            m.OnboardingState(user_id=user_id),
            m.ActivationRedemption(used_by=user_id, code="LEGACY"),
            ActivationCode(batch_id=batch.id, digest=sha256(b"TEST").hexdigest(), suffix="TEST", used_by=user_id, used_at=m.utcnow()),
            Audit(actor_id=user_id, action="edit"),
            Audit(actor_id=peer, target_id=user_id, action="edit"),
            CommunityBlock(user_id=user_id, blocked_user_id=peer),
            CommunityBlock(user_id=peer, blocked_user_id=user_id),
            CommunityReport(user_id=user_id, letter_id=peer_letter, reason="report"),
            CommunityReport(user_id=peer, letter_id=peer_letter, reply_id=reply.id, reason="report"),
            MessageReceipt(user_id=user_id, request_id="accept", template_id="test", choice="accept"),
            Order(user_id=user_id, request_id="order", plan_id="test", snapshot={}, amount=1, duration_days=7, expires_at=m.utcnow()),
        ])
        db.commit()

    assert client.delete("/api/account").status_code == 401
    result = delete_with_id(client, "/api/account", headers, "delete-account")
    assert result.status_code == 200, result.json()
    assert result.json() == {"ok": True}
    assert delete_with_id(client, "/api/account", headers, "delete-account").status_code == 401
    assert client.get("/api/state", headers=second_headers).status_code == 401
    assert client.get("/api/auth/me", headers=peer_headers).status_code == 200
    assert client.post("/api/auth/login", json={"username": "tester", "password": "secure-test-password"}).status_code == 401
    with _RawSessionLocal() as db:
        for table in Base.metadata.sorted_tables:
            predicates = [table.c[name] == user_id for name in (
                "user_id", "author_user_id", "blocked_user_id", "actor_id", "target_id", "used_by",
            ) if name in table.c]
            if predicates:
                assert db.scalar(select(table).where(or_(*predicates))) is None, table.name
        assert db.get(m.User, user_id) is None
        assert db.get(m.TreeholeLetter, peer_letter) is not None
        assert db.scalar(select(CommunityReport.id)) is None
        assert db.scalar(select(ActivationCode.used_at)) is not None
    assert client.post("/api/activation/redeem", headers=peer_headers, json={"code": "TEST"}).json()["code"] == "CODE_USED"
    while run_one():
        pass
    assert all(client.get(url).status_code == 404 for url in deleted_urls + unscoped_urls)
    assert all(client.get(url).status_code == 200 for url in retained_urls)


@pytest.mark.parametrize("delete_account", [False, True])
def test_partial_media_delete_keeps_business_rows_deleted_and_retries(client, monkeypatch, delete_account):
    user_id, headers, _ = account(client)
    state = set_relationship(client, headers)
    assert archive(client, headers, state).status_code == 200
    companion_id = state["current_companion_id"]
    storage = ObjectStore()
    keys = [storage.upload(f"{name}.png", b"test-media", prefix=uuid4().hex) for name in ("a", "b")]
    keys.sort()
    urls = [storage.presigned_url(key) for key in keys]
    with _RawSessionLocal() as db:
        db.add_all([
            m.PhotoMemory(user_id=user_id, companion_id=companion_id, photo_key=key, title="test", description="")
            for key in keys
        ])
        db.commit()

    delete = ObjectStore.delete
    attempts = []

    def fail_second(self, key):
        # A simultaneous writer must be able to take the lock while storage is called.
        with _RawSessionLocal() as db:
            db.execute(text("BEGIN IMMEDIATE"))
            assert db.get(m.Companion, companion_id) is None
            assert db.scalar(select(m.PhotoMemory.id).where(m.PhotoMemory.user_id == user_id)) is None
        attempts.append(key)
        if len(attempts) == 2:
            raise StorageError("test failure")
        delete(self, key)

    monkeypatch.setattr(ObjectStore, "delete", fail_second)
    path = "/api/account" if delete_account else f"/api/companions/{companion_id}"
    assert client.delete(path, headers=headers).status_code == 200
    assert attempts == []
    assert run_one() and run_one() and not run_one()
    assert attempts == keys
    assert [client.get(url).status_code for url in urls] == [404, 200]
    with _RawSessionLocal() as db:
        assert db.get(m.Companion, companion_id) is None
        retry = db.scalars(select(Job).where(Job.kind == "media_delete")).one()
        assert retry.status == "retry" and retry.payload == {"key": keys[1]}
        # A cleanup job is kept even after exceeding the regular attempt limit.
        retry.attempts = 3
        retry.due_at = m.utcnow()
        db.commit()

    with monkeypatch.context() as patch:
        def unavailable(self, key):
            raise StorageError("test failure")
        patch.setattr(ObjectStore, "delete", unavailable)
        assert run_one()
    with _RawSessionLocal() as db:
        retry = db.scalars(select(Job).where(Job.kind == "media_delete")).one()
        assert retry.status == "retry" and retry.attempts == 4
        retry.due_at = m.utcnow()
        db.commit()
    assert run_one() and not run_one()
    assert attempts == [*keys, keys[1]]
    assert all(client.get(url).status_code == 404 for url in urls)


def test_chat_in_flight_does_not_restore_deleted_account(client, monkeypatch):
    user_id, headers, _ = account(client)
    started, release = Event(), Event()
    original_chat = LLMClient.chat

    def slow_chat(self, *args, **kwargs):
        started.set()
        assert release.wait(5)
        return original_chat(self, *args, **kwargs)

    monkeypatch.setattr(LLMClient, "chat", slow_chat)
    with ThreadPoolExecutor(max_workers=1) as pool:
        pending_chat = pool.submit(client.post, "/api/chat", headers=headers, json={
            "message": "今天有些想念", "request_id": "in-flight",
        })
        try:
            assert started.wait(3)
            assert client.delete("/api/account", headers=headers).status_code == 200
        finally:
            release.set()
        response = pending_chat.result()
    assert response.status_code == 401, response.json()
    with _RawSessionLocal() as db:
        assert db.get(m.User, user_id) is None
        assert db.scalar(select(Operation.id).where(Operation.user_id == user_id)) is None
        assert db.scalar(select(m.ChatMessage.id).where(m.ChatMessage.user_id == user_id)) is None


def test_password_login_in_flight_cannot_create_a_session_after_account_deletion(client, monkeypatch):
    from api import routes

    user_id, headers, _ = account(client)
    started, release = Event(), Event()
    original_verify = routes.verify_password

    def slow_verify(*args):
        started.set()
        assert release.wait(5)
        return original_verify(*args)

    monkeypatch.setattr(routes, "verify_password", slow_verify)
    with ThreadPoolExecutor(max_workers=1) as pool:
        pending_login = pool.submit(client.post, "/api/auth/login", json={
            "username": "tester", "password": "secure-test-password",
        })
        try:
            assert started.wait(3)
            assert client.delete("/api/account", headers=headers).status_code == 200
        finally:
            release.set()
        response = pending_login.result()
    assert response.status_code == 401, response.json()
    with _RawSessionLocal() as db:
        assert db.scalar(select(m.AuthSession.token).where(m.AuthSession.user_id == user_id)) is None


def test_worker_continues_if_account_is_deleted_during_job(client, monkeypatch):
    from admin_cli import run_one
    from memory.db import SessionLocal

    user_id, headers, state = account(client)
    with _RawSessionLocal() as db:
        db.add(Job(
            kind="memory", user_id=user_id, companion_id=state["current_companion_id"],
            payload={"message": "test", "type": "chat"}, dedupe_key="job-being-deleted",
        ))
        db.commit()

    def delete_during_job(*args):
        assert client.delete("/api/account", headers=headers).status_code == 200
        SessionLocal().add(m.MemoryEntry(user_id=user_id, content="late write"))

    monkeypatch.setattr("memory.async_write._do_write", delete_during_job)
    assert run_one()
    assert not run_one()
    with _RawSessionLocal() as db:
        assert db.get(m.User, user_id) is None
        assert db.scalar(select(Job.id).where(Job.user_id == user_id)) is None
        assert db.scalar(select(m.MemoryEntry.id).where(m.MemoryEntry.user_id == user_id)) is None


def test_storage_delete_uses_full_cos_key_without_network():
    storage = ObjectStore()
    storage._cos = Mock()
    storage._bucket = "test-bucket"
    storage.delete("photo/example.png")
    storage._cos.delete_object.assert_called_once_with(Bucket="test-bucket", Key="photo/example.png")


def test_receipt_recovery_tolerates_deletion_before_the_write_lock(client):
    from api.b07 import recover_operation

    user_id, headers, _ = account(client)
    with _RawSessionLocal() as db:
        op = Operation(
            user_id=user_id, request_id="expired", fingerprint="expired", endpoint="/api/chat",
            lease_expires_at=m.utcnow() - timedelta(seconds=1),
        )
        db.add(op)
        db.commit()
        assert client.delete("/api/account", headers=headers).status_code == 200
        assert recover_operation(db, op) is None


def test_state_in_flight_cannot_restore_deleted_account(client, monkeypatch):
    from memory import store

    user_id, headers, _ = account(client)
    started, release = Event(), Event()
    original_get_user = store.get_or_create_user

    def slow_get_user(*args, **kwargs):
        started.set()
        assert release.wait(5)
        return original_get_user(*args, **kwargs)

    monkeypatch.setattr(store, "get_or_create_user", slow_get_user)
    with ThreadPoolExecutor(max_workers=1) as pool:
        pending_state = pool.submit(client.get, "/api/state", headers=headers)
        try:
            assert started.wait(3)
            assert client.delete("/api/account", headers=headers).status_code == 200
        finally:
            release.set()
        assert pending_state.result().status_code == 401
    with _RawSessionLocal() as db:
        assert db.get(m.User, user_id) is None
        assert db.get(m.UserState, user_id) is None
        assert db.scalar(select(m.Companion.id).where(m.Companion.user_id == user_id)) is None


def test_photo_in_flight_removes_uploaded_media_after_account_deletion(client, monkeypatch):
    user_id, headers, _ = account(client)
    image = BytesIO()
    Image.new("RGB", (2, 2)).save(image, format="PNG")
    started, release = Event(), Event()
    original_upload = ObjectStore.upload
    urls = []

    def slow_upload(self, *args, **kwargs):
        key = original_upload(self, *args, **kwargs)
        urls.append(self.presigned_url(key))
        started.set()
        assert release.wait(5)
        return key

    monkeypatch.setattr(ObjectStore, "upload", slow_upload)
    with ThreadPoolExecutor(max_workers=1) as pool:
        pending_photo = pool.submit(
            client.post, "/api/photo/upload", headers=headers, data={"user_id": user_id},
            files={"file": ("photo.png", image.getvalue(), "image/png")},
        )
        try:
            assert started.wait(3)
            assert client.get(urls[0]).status_code == 200
            assert client.delete("/api/account", headers=headers).status_code == 200
        finally:
            release.set()
        assert pending_photo.result().status_code == 401
    assert client.get(urls[0]).status_code == 404
    with _RawSessionLocal() as db:
        assert db.scalar(select(m.PhotoMemory.id).where(m.PhotoMemory.user_id == user_id)) is None


def test_reply_in_flight_cannot_attach_to_a_deleted_letter(client, monkeypatch):
    from agent import treehole

    user_id, owner_headers, state = account(client)
    _, reply_headers, _ = account(client, "peer")
    with _RawSessionLocal() as db:
        letter = m.TreeholeLetter(
            author_user_id=user_id, companion_id=state["current_companion_id"],
            content="test letter", status="published",
        )
        db.add(letter)
        db.commit()
        letter_id = letter.id

    started, release = Event(), Event()

    def slow_scan(*args):
        started.set()
        assert release.wait(5)
        return {"clean": True}

    monkeypatch.setattr(treehole, "reply_eligibility", lambda *args: {"eligible": True})
    monkeypatch.setattr(treehole, "scan_pii", slow_scan)
    with ThreadPoolExecutor(max_workers=1) as pool:
        pending_reply = pool.submit(client.post, "/api/treehole/reply", headers=reply_headers, json={
            "letter_id": letter_id, "content": "test reply",
        })
        try:
            assert started.wait(3)
            assert client.delete("/api/account", headers=owner_headers).status_code == 200
        finally:
            release.set()
        response = pending_reply.result()
    assert response.status_code == 404
    assert response.json()["code"] == "NOT_FOUND"
    with _RawSessionLocal() as db:
        assert db.scalar(select(m.TreeholeReply.id).where(m.TreeholeReply.letter_id == letter_id)) is None


def test_delete_archive_removes_receipts_with_cross_companion_payloads(client):
    user_id, headers, _ = account(client)
    archived = set_relationship(client, headers)
    assert archive(client, headers, archived).status_code == 200
    old_id = archived["current_companion_id"]
    current = client.post("/api/companions", headers=headers, json={
        "relationship_type": "pet", "request_id": "cross-companion-snapshot",
    })
    assert current.status_code == 200
    assert old_id in {c["id"] for c in current.json()["companions"]}
    current_id = current.json()["current_companion_id"]

    with _RawSessionLocal() as db:
        db.add_all([
            Operation(user_id=user_id, companion_id=current_id, request_id="nested-error",
                      fingerprint="error", endpoint="/api/relationship", status="failed",
                      error={"detail": [{"companion_id": old_id}]}),
            Operation(user_id=user_id, companion_id=current_id, request_id="unrelated",
                      fingerprint="other", endpoint="/api/relationship", status="completed",
                      result={"companion_id": current_id}),
        ])
        db.commit()

    assert client.delete(f"/api/companions/{old_id}", headers=headers).status_code == 200
    for receipt in ("cross-companion-snapshot", "nested-error"):
        assert client.get(f"/api/operations/{receipt}", headers=headers).status_code == 404
    assert client.get("/api/operations/unrelated", headers=headers).json()["result"] == {"companion_id": current_id}


def test_account_delete_clears_admin_receipt_payloads_referencing_account(client):
    user_id, headers, _ = account(client)
    admin_id, admin_headers, _ = account(client, "privacy-admin")
    other_id, _, _ = account(client, "privacy-other")
    with _RawSessionLocal() as db:
        db.get(m.User, admin_id).role = "admin"
        db.add(Operation(user_id=admin_id, request_id="target-error", fingerprint="error",
                         endpoint="/api/admin/users", status="failed",
                         error={"detail": {"user_id": user_id, "nickname": "old name"}}))
        db.commit()
    for target, request_id in ((user_id, "target-edit"), (other_id, "other-edit")):
        edit = client.patch(f"/api/admin/users/{target}", headers=admin_headers,
                            json={"nickname": "edited", "request_id": request_id})
        assert edit.status_code == 200 and edit.json()["id"] == target

    assert client.delete("/api/account", headers=headers).status_code == 200
    for request_id in ("target-edit", "target-error"):
        receipt = client.get(f"/api/operations/{request_id}", headers=admin_headers).json()
        assert receipt["result"] is None and receipt["error"] is None and receipt["resource_id"] is None
    receipt = client.get("/api/operations/other-edit", headers=admin_headers).json()
    assert receipt["result"]["id"] == other_id


def test_delete_archive_erases_replies_authored_by_that_companion(client):

    user_id, headers, _ = account(client)
    peer, _, peer_state = account(client, "reply-peer")
    old = set_relationship(client, headers)
    assert archive(client, headers, old).status_code == 200
    old_id = old["current_companion_id"]
    with _RawSessionLocal() as db:
        letter = m.TreeholeLetter(author_user_id=peer, companion_id=peer_state["current_companion_id"],
                                  content="peer letter", status="published")
        db.add(letter)
        db.commit()
        letter_id = letter.id

    posted = client.post("/api/treehole/reply", headers=headers,
                         json={"letter_id": letter_id, "content": "陪你慢慢走过这段时间"})
    assert posted.status_code == 200, posted.json()
    reply_id = posted.json()["reply_id"]

    with _RawSessionLocal() as db:
        reply = db.get(m.TreeholeReply, reply_id)
        assert reply.author_companion_id == old_id and reply.author_user_id == user_id
        db.add(CommunityReport(user_id=peer, letter_id=letter_id, reply_id=reply_id, reason="test"))
        db.add(m.TreeholeSeen(user_id=peer, companion_id=peer_state["current_companion_id"],
                             kind="reply_received", ref_id=reply_id))
        db.commit()
    assert client.delete(f"/api/companions/{old_id}", headers=headers).status_code == 200
    with _RawSessionLocal() as db:
        assert db.get(m.TreeholeLetter, letter_id) is not None
        assert db.get(m.TreeholeReply, reply_id) is None
        assert db.scalar(select(CommunityReport.id).where(CommunityReport.reply_id == reply_id)) is None
        assert db.scalar(select(m.TreeholeSeen.id).where(m.TreeholeSeen.ref_id == reply_id)) is None
