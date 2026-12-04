"""Independent administrator initialization and durable job worker. No web signup escalation."""
import argparse,getpass,sys,importlib,time,signal
import logging
import traceback
from uuid import uuid4
from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta
from sqlalchemy import and_, func, or_, select, text, update
from sqlalchemy.exc import OperationalError
from config import validate_runtime
from memory.db import init_db,_RawSessionLocal
from memory.scope import current_db
from memory import models as m
from memory.b07_models import Audit,Job,MessageReceipt
from memory.jobs import JOB_LEASE, clear_job_lease, expired_job_lease, owned_job_lease, renew_job_lease
from memory.media_cleanup import MEDIA_DELETE
from auth import hash_password


logger = logging.getLogger(__name__)


def init_admin(username):
    password=getpass.getpass('New administrator password: ')
    if len(password)<12:raise ValueError('Use at least 12 characters')
    if password!=getpass.getpass('Repeat password: '):raise ValueError('Passwords differ')
    with _RawSessionLocal() as db:
        db.execute(text('BEGIN IMMEDIATE'))
        if db.scalar(select(m.UserAuth).where(m.UserAuth.username==username.lower())):raise ValueError('Account already exists; initialization does not promote existing users')
        u=m.User(role='admin',account_status='active');db.add(u);db.flush()
        digest,salt=hash_password(password)
        db.add(m.UserAuth(user_id=u.id,username=username.lower(),password_hash=digest,password_salt=salt))
        db.add(Audit(actor_id='local-cli',action='initialize_admin',target_id=u.id));db.commit()
        print('Administrator initialized. No token or password printed.')


class JobLeaseLost(Exception):
    pass


def run_one():
    with _RawSessionLocal() as db:
        db.execute(text('BEGIN IMMEDIATE'))
        now = m.utcnow()
        job = db.scalar(select(Job).where(or_(
            and_(Job.status.in_(['pending','retry']), Job.due_at <= now),
            expired_job_lease(now),
        )).order_by(Job.due_at, Job.id).limit(1))
        if job is None:
            return False
        if job.status == 'running' and job.kind == 'message':
            job.status = 'unknown'
            job.error_code = 'WORKER_INTERRUPTED'
            job.updated_at = now
            clear_job_lease(job)
            db.finish()
            return True

        claim = uuid4().hex
        job.status = 'running'
        job.attempts += 1
        job.updated_at = now
        job.leased_until = now + JOB_LEASE
        job.lease_token = claim
        db.finish()
        with renew_job_lease(job.id, claim):
            _run_claimed_job(db, job, claim)
        return True


def _run_claimed_job(db, job, claim):
    job_id = job.id
    cleanup = job.kind == MEDIA_DELETE
    db.info.update(managed=True, borrowed=True, user_id=job.user_id,
                   companion_id=job.companion_id, request_id='job:'+job_id)
    context = current_db.set(db)
    try:
        user = db.get(m.User, job.user_id) if not cleanup else None
        c = db.get(m.Companion, job.companion_id) if job.companion_id else None
        if cleanup:
            from gateway.storage import ObjectStore
            ObjectStore().delete(job.payload['key'])
        elif not user or user.account_status != 'active' or (job.companion_id and (not c or c.archived_at)):
            job.status = 'cancelled'
            job.error_code = 'ACCOUNT_OR_COMPANION_INACTIVE'
        elif job.kind=='message':
            from api.subscriptions import templates
            from gateway.messages import send_message,MessageError
            t=next((t for t in templates() if t['id']==job.payload['template_id'] and t['purpose']==job.payload['purpose']),None)
            latest=db.scalar(select(MessageReceipt).where(MessageReceipt.user_id==job.user_id,MessageReceipt.template_id==job.payload['template_id']).order_by(MessageReceipt.created_at.desc()))
            if not t or not latest or latest.choice!='accept':raise MessageError('CONSENT_OR_TEMPLATE_UNAVAILABLE')
            send_message(job.user_id,t);job.status='sent'
        elif job.kind=='memory':
            from memory.async_write import _do_write
            extractor=None
            if job.payload.get('extractor'):
                allowed={'memory.breakup.extract':'extract_breakup_turn','memory.loved_one.extract':'extract_loved_one_turn','memory.pet.extract':'extract_pet_turn'}
                if job.payload['extractor'] not in allowed:raise ValueError('Unsupported extractor')
                extractor=getattr(importlib.import_module(job.payload['extractor']),allowed[job.payload['extractor']])
            _do_write(job.user_id,job.payload['message'],job.payload['type'],extractor);job.status='completed'
        elif job.kind=='portrait':
            from memory.portrait import merge_if_due
            from gateway.client import LLMClient
            merge_if_due(db,job.user_id,LLMClient());job.status='completed'
        elif job.kind=='report':
            from agent.async_report import _do_report
            _do_report(job.user_id,job.payload['session_id'],job.payload['loss_type'],job.payload['history']);job.status='completed'
        elif job.kind=='weekly':
            from agent.weekly import _do
            _do(job.user_id,job.payload['week_key']);job.status='completed'
        elif job.kind=='summary':
            from agent.history_summary import _do
            _do(job.user_id,job.payload['date_key'],job.payload['status'],());job.status='completed'
        else:raise ValueError('Unsupported job')
        # This write acquires the SQLite lock before checking the claim, even when
        # the handler made no database changes. Previous flushes roll back on loss.
        owned_until = db.execute(update(Job).where(owned_job_lease(job_id, claim))
                                 .values(leased_until=Job.leased_until)
                                 .execution_options(synchronize_session=False)
                                 .returning(Job.leased_until)).scalar_one_or_none()
        if owned_until is None or owned_until <= m.utcnow():
            raise JobLeaseLost()
        if cleanup:
            db.delete(job)
        else:
            from memory.jobs import flush_intents
            flush_intents(db)
            if c and job.status != 'cancelled':
                db.refresh(c)
                if c.archived_at:
                    raise ValueError('Companion archived during processing')
            job.updated_at = m.utcnow()
            clear_job_lease(job)
        db.finish()
    except JobLeaseLost:
        db.rollback()
    except Exception as exc:
        db.rollback()
        _fail_claimed_job(db, job_id, claim, exc, cleanup)
    finally:
        current_db.reset(context)
        db.info['borrowed'] = False


def _fail_claimed_job(db, job_id, claim, exc, cleanup):
    from gateway.messages import MessageError

    db.execute(text('BEGIN IMMEDIATE'))
    job = db.scalar(select(Job).where(owned_job_lease(job_id, claim)))
    if job is None or job.leased_until <= m.utcnow():
        db.rollback()
        return
    if cleanup:
        job.status = 'retry'
    else:
        user = db.get(m.User, job.user_id)
        companion = db.get(m.Companion, job.companion_id) if job.companion_id else None
        inactive = not user or user.account_status != 'active' or (
            job.companion_id and (not companion or companion.archived_at)
        )
        retryable = not isinstance(exc, MessageError) or exc.retryable
        job.status = (
            'cancelled' if inactive and job.kind != 'message'
            else 'unknown' if isinstance(exc, MessageError) and exc.unknown
            else 'retry' if retryable and job.attempts < 3
            else 'failed'
        )
    job.error_code = (
        'ACCOUNT_OR_COMPANION_INACTIVE' if job.status == 'cancelled'
        else exc.code if isinstance(exc, MessageError) else type(exc).__name__
    )
    job.updated_at = m.utcnow()
    job.due_at = job.updated_at + timedelta(seconds=60 * 2 ** min(job.attempts, 6))
    clear_job_lease(job)
    if job.kind == 'report' and job.status != 'cancelled':
        interview = db.get(m.InterviewSession, job.payload['session_id'])
        if interview:
            state = dict(interview.state or {})
            state.update(generating=job.status == 'retry', report_failed=job.status == 'failed')
            interview.state = state
    db.finish()


def recover_jobs():
    # Run only after stopping old worker processes. Unknown sends remain blocked for human review.
    with _RawSessionLocal() as db:
        db.execute(text('BEGIN IMMEDIATE'))
        for j in db.scalars(select(Job).where(expired_job_lease(m.utcnow()))):
            j.status='unknown' if j.kind=='message' else 'retry';j.error_code='WORKER_INTERRUPTED'
            clear_job_lease(j)
        db.commit()
        from api.b07 import recover_operation
        from memory.b07_models import Operation
        for op in db.scalars(select(Operation).where(Operation.status=="processing")):
            recover_operation(db,op);db.commit()


RECONCILE_INTERVAL = 60


def reconcile_orders(limit=20, *, should_stop=lambda: False):
    """Query due orders independently, retaining the original provider order IDs."""
    from gateway.payments import configured, WeChatPay
    from memory.b07_models import Order
    from api.subscriptions import refresh_order

    if not configured():
        return 0
    with _RawSessionLocal() as listing:
        ids = list(listing.scalars(select(Order.id).where(
            Order.status.in_(['processing', 'unpaid']),
            or_(Order.reconcile_after.is_(None), Order.reconcile_after <= m.utcnow()),
        ).order_by(func.coalesce(Order.reconcile_after, Order.created_at), Order.id).limit(limit)))

    count = 0
    for order_id in ids:
        if should_stop():
            break
        with _RawSessionLocal() as db:
            try:
                order = db.get(Order, order_id)
                if order is None or order.status not in ('processing', 'unpaid'):
                    continue
                if order.reconcile_after and order.reconcile_after > m.utcnow():
                    continue
                refresh_order(db, order, tolerate_unknown=False)
                db.finish()
                if order.status == 'unpaid' and order.expires_at <= m.utcnow():
                    WeChatPay().close(order)
                    db.execute(text('BEGIN IMMEDIATE'))
                    db.refresh(order)
                    if not order.paid_at:
                        order.status = 'expired'
                order.reconcile_failures = 0
                order.reconcile_after = m.utcnow() + timedelta(seconds=RECONCILE_INTERVAL)
                db.finish()
                count += 1
            except Exception as exc:
                db.rollback()
                logger.warning('Payment order reconciliation failed (%s)', type(exc).__name__)
                try:
                    db.execute(text('BEGIN IMMEDIATE'))
                    order = db.get(Order, order_id, populate_existing=True)
                    if order and order.status in ('processing', 'unpaid'):
                        order.reconcile_failures += 1
                        seconds = min(3600, RECONCILE_INTERVAL * 2 ** min(order.reconcile_failures, 6))
                        order.reconcile_after = m.utcnow() + timedelta(seconds=seconds)
                    db.finish()
                except OperationalError:
                    db.rollback()
                    logger.warning('Unable to record payment order reconciliation backoff')
    return count


def _reconcile_in_background(should_stop):
    try:
        reconcile_orders(should_stop=should_stop)
    except Exception as exc:
        logger.warning('Payment reconciliation sweep failed (%s)', type(exc).__name__)


def run_worker(*, forever, max_jobs, poll_seconds, should_stop, wait):
    with ThreadPoolExecutor(max_workers=1, thread_name_prefix='payment-reconcile') as reconciler:
        return _run_queue(forever, max_jobs, poll_seconds, should_stop, wait, reconciler)


def _run_queue(forever, max_jobs, poll_seconds, should_stop, wait, reconciler):
    count = 0
    last_reconcile = None
    sweep = None
    backoff = 1
    poll_interval = max(0.2, min(poll_seconds, 30))

    while not should_stop():
        now = time.monotonic()
        if (sweep is None or sweep.done()) and (last_reconcile is None or now - last_reconcile >= RECONCILE_INTERVAL):
            last_reconcile = now
            sweep = reconciler.submit(_reconcile_in_background, should_stop if forever else lambda: False)
        try:
            worked = run_one()
        except OperationalError:
            if not forever:
                raise
            logger.warning('Worker database operation failed; retrying in %ss', backoff)
        except Exception as exc:
            if not forever:
                raise
            # Exception messages can contain SQL parameters or provider data.
            logger.error('Worker iteration failed (%s); retrying in %ss\nTraceback (most recent call last):\n%s',
                         type(exc).__name__, backoff, ''.join(traceback.format_tb(exc.__traceback__)))
        else:
            backoff = 1
            if worked:
                count += 1
            if not forever and (not worked or count >= max_jobs):
                break
            if not worked and not should_stop():
                wait(poll_interval)
            continue

        if not should_stop():
            wait(backoff)
        backoff = min(backoff * 2, 30)

    return count


def treehole_pending():
    """待审核的树洞信和回信，审核时照编号放行或退回。"""
    import json
    with _RawSessionLocal() as db:
        letters=db.scalars(select(m.TreeholeLetter).where(m.TreeholeLetter.status=='pending_review').order_by(m.TreeholeLetter.created_at)).all()
        replies=db.scalars(select(m.TreeholeReply).where(m.TreeholeReply.status=='pending_review').order_by(m.TreeholeReply.created_at)).all()
        out={'letters':[{'id':L.id,'created_at':str(L.created_at),'content':L.content} for L in letters],
             'replies':[{'id':r.id,'created_at':str(r.created_at),'content':r.content,
                         'letter':(lambda L:L.content if L else None)(db.get(m.TreeholeLetter,r.letter_id))} for r in replies]}
    print(json.dumps(out,ensure_ascii=False,indent=1))
    return out


def treehole_review(kind,item_id,decision):
    """放行或退回一封待审的信或回信；已经审过的不改。"""
    model,ok={'letter':(m.TreeholeLetter,'published'),'reply':(m.TreeholeReply,'delivered')}[kind]
    with _RawSessionLocal() as db:
        row=db.get(model,item_id)
        if row is None:raise SystemExit(f'{kind} {item_id} 不存在')
        if row.status!='pending_review':raise SystemExit(f'{kind} {item_id} 已是 {row.status}，不再改')
        row.status=ok if decision=='approve' else 'rejected'
        if kind=='reply':row.reviewed_at=m.utcnow()
        db.commit()
        print(kind,item_id,row.status)
        return row.status


def main():
    parser=argparse.ArgumentParser()
    sub=parser.add_subparsers(dest='command',required=True)
    p=sub.add_parser('init-admin');p.add_argument('--username',required=True)
    sub.add_parser('migrate')
    sub.add_parser('reconcile-orders')
    p=sub.add_parser('worker');p.add_argument('--max-jobs',type=int,default=100);p.add_argument('--forever',action='store_true');p.add_argument('--poll-seconds',type=float,default=3)
    sub.add_parser('recover-stopped-worker')
    sub.add_parser('treehole-pending')
    p=sub.add_parser('treehole-review');p.add_argument('kind',choices=['letter','reply']);p.add_argument('id');p.add_argument('decision',choices=['approve','reject'])
    args=parser.parse_args();validate_runtime();init_db()
    if args.command=='init-admin':init_admin(args.username)
    elif args.command=='treehole-pending':treehole_pending()
    elif args.command=='treehole-review':treehole_review(args.kind,args.id,args.decision)
    elif args.command=='worker':
        stopped=False
        def stop(*_):
            nonlocal stopped
            stopped=True

        def should_stop():
            return stopped

        def wait(seconds):
            deadline = time.monotonic() + seconds
            while not stopped:
                remaining = deadline - time.monotonic()
                if remaining <= 0:
                    break
                time.sleep(min(remaining, 0.2))

        signal.signal(signal.SIGTERM,stop);signal.signal(signal.SIGINT,stop)
        count = run_worker(forever=args.forever, max_jobs=args.max_jobs,
                           poll_seconds=args.poll_seconds, should_stop=should_stop, wait=wait)
        print(f'Processed {count} jobs; stopped cleanly')
    elif args.command=='reconcile-orders':print(f'Reconciled {reconcile_orders()} original orders')
    elif args.command=='recover-stopped-worker':recover_jobs()
    else:print('Migration complete')

if __name__=='__main__':main()
