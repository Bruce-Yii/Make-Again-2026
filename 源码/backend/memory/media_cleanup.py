"""Durable, idempotent removal of objects outside business transactions."""
import hashlib
import logging
from contextlib import contextmanager
from datetime import timedelta

from sqlalchemy import delete, update
from sqlalchemy.dialects.sqlite import insert
from sqlalchemy.exc import OperationalError

from gateway.storage import object_key

from memory.b07_models import Job
from memory.db import _RawSessionLocal
from memory.models import utcnow

MEDIA_DELETE = "media_delete"


def _dedupe_key(key):
    return f"{MEDIA_DELETE}:{hashlib.sha256(key.encode()).hexdigest()}"


def queue_media_deletion(db, keys, *, due_at=None):
    """Use the caller's transaction so business deletion and cleanup commit together."""
    for key in sorted(set(keys)):
        db.execute(insert(Job).values(
            kind=MEDIA_DELETE, user_id="", dedupe_key=_dedupe_key(key),
            payload={"key": key}, due_at=due_at or utcnow(),
        ).on_conflict_do_nothing(index_elements=[Job.dedupe_key]))


def discard_uploads(storage, keys):
    """Try immediate cleanup and persist each failed removal for the worker."""
    remaining = []
    for key in dict.fromkeys(keys):
        try:
            storage.delete(key)
        except Exception:
            # Local I/O and storage providers can also fail outside StorageError.
            remaining.append(key)
    if remaining:
        with _RawSessionLocal() as db:
            queue_media_deletion(db, remaining)
            db.commit()


@contextmanager
def temporary_upload(storage, key, data, *, content_type, prefix):
    """Reserve cleanup before uploading, including when the provider result is unknown."""
    planned_key = object_key(key, prefix)
    with _RawSessionLocal() as db:
        # The delayed job covers a process exit during the bounded provider calls.
        queue_media_deletion(db, [planned_key], due_at=utcnow() + timedelta(hours=1))
        db.commit()

    uploaded_key = planned_key
    try:
        uploaded_key = storage.upload(key, data, content_type=content_type, prefix=prefix)
        yield uploaded_key
    finally:
        job = Job.dedupe_key == _dedupe_key(planned_key)
        try:
            storage.delete(uploaded_key)
        except Exception:
            action = update(Job).where(job).values(due_at=utcnow())
        else:
            action = delete(Job).where(job)
        try:
            with _RawSessionLocal() as db:
                db.execute(action)
                db.commit()
        except OperationalError:
            # The reservation remains due after its grace period.
            logging.getLogger(__name__).warning("Unable to expedite temporary media cleanup")
