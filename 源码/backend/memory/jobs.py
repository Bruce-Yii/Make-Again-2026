"""Queue intents with their originating transaction; no in-process fire-and-forget."""
import hashlib,json
from contextlib import contextmanager
from datetime import timedelta
from threading import Event, Thread
from sqlalchemy import and_, or_, select, update
from sqlalchemy.exc import OperationalError
from memory.scope import current_db
from memory.b07_models import Job
from memory.db import _RawSessionLocal
from memory.models import utcnow

def enqueue(kind,user_id,payload,dedupe=None):
    db=current_db.get()
    if db is None: raise RuntimeError('Background work requires a managed transaction')
    cid=db.info.get('companion_id')
    key=dedupe or f'{kind}:{user_id}:{cid}:{db.info.get("request_id") or hashlib.sha256(json.dumps(payload,sort_keys=True).encode()).hexdigest()}'
    # Delay insertion until external calls are finished, keeping SQLite write locks short.
    db.info.setdefault('job_intents',[]).append(dict(kind=kind,user_id=user_id,companion_id=cid,payload=payload,dedupe_key=key))

def flush_intents(db):
    for args in db.info.pop('job_intents',[]):
        if not db.scalar(select(Job).where(Job.dedupe_key==args['dedupe_key'])): db.add(Job(**args))


JOB_LEASE = timedelta(minutes=5)
HEARTBEAT_SECONDS = 60


def expired_job_lease(now):
    return and_(Job.status == "running", or_(
        Job.leased_until <= now,
        and_(Job.leased_until.is_(None), Job.updated_at <= now - JOB_LEASE),
    ))


def owned_job_lease(job_id, token):
    return and_(Job.id == job_id, Job.status == "running", Job.lease_token == token)


@contextmanager
def renew_job_lease(job_id, token):
    stop = Event()

    def heartbeat():
        while not stop.wait(HEARTBEAT_SECONDS):
            try:
                with _RawSessionLocal() as db:
                    now = utcnow()
                    renewed = db.execute(update(Job).where(
                        owned_job_lease(job_id, token), Job.leased_until > now,
                    ).values(leased_until=now + JOB_LEASE)).rowcount
                    db.commit()
                    if not renewed:
                        return
            except OperationalError:
                # A busy writer can finish before the next heartbeat or lease expiry.
                continue

    thread = Thread(target=heartbeat, name="job-lease", daemon=True)
    thread.start()
    try:
        yield
    finally:
        stop.set()
        thread.join()


def clear_job_lease(job):
    job.leased_until = None
    job.lease_token = None
