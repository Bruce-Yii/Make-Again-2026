import signal
import sqlite3
from datetime import timedelta
from threading import Event

from sqlalchemy.exc import OperationalError

import admin_cli
from api import subscriptions
from gateway import payments
from memory.b07_models import Order
from memory.db import _RawSessionLocal
from memory.models import utcnow


def test_worker_retries_database_lock_and_stops_on_signal(monkeypatch, capsys, caplog):
    handlers = {}
    attempt_times = []
    now = 100.0

    def run_one():
        attempt_times.append(now)
        attempts = len(attempt_times)
        if attempts in (1, 2, 4):
            raise OperationalError(None, None, sqlite3.OperationalError('database is locked'))
        if attempts == 3:
            return True
        handlers[signal.SIGTERM](signal.SIGTERM, None)
        return False

    monkeypatch.setattr(admin_cli.sys, 'argv', ['admin_cli.py', 'worker', '--forever'])
    monkeypatch.setattr(admin_cli, 'validate_runtime', lambda: None)
    monkeypatch.setattr(admin_cli, 'init_db', lambda: None)
    monkeypatch.setattr(admin_cli.signal, 'signal', handlers.__setitem__)
    monkeypatch.setattr(admin_cli, 'run_one', run_one)
    monkeypatch.setattr(admin_cli, 'reconcile_orders', lambda **kwargs: 0)
    # Use a synthetic clock so that the signal-aware polling wait takes no wall time.
    def sleep(seconds):
        nonlocal now
        now += seconds

    monkeypatch.setattr(admin_cli.time, 'monotonic', lambda: now)
    monkeypatch.setattr(admin_cli.time, 'sleep', sleep)
    admin_cli.main()

    assert set(handlers) == {signal.SIGTERM, signal.SIGINT}
    assert attempt_times == [100, 101, 103, 103, 104]
    assert 'Processed 1 jobs; stopped cleanly' in capsys.readouterr().out
    assert caplog.text.count('database operation failed') == 3


def test_worker_drains_queue_while_reconciliation_is_blocked_then_fails(monkeypatch, caplog):
    started, release = Event(), Event()
    jobs = []
    stopped = False

    def reconcile(**kwargs):
        started.set()
        assert release.wait(3)
        raise RuntimeError('synthetic provider response')

    def run_one():
        nonlocal stopped
        assert started.wait(3)
        jobs.append('report')
        stopped = True
        release.set()
        return True

    monkeypatch.setattr(admin_cli, 'reconcile_orders', reconcile)
    monkeypatch.setattr(admin_cli, 'run_one', run_one)
    count = admin_cli.run_worker(forever=True, max_jobs=100, poll_seconds=3,
                                 should_stop=lambda: stopped, wait=lambda _: None)
    assert count == 1 and jobs == ['report']
    assert 'Payment reconciliation sweep failed (RuntimeError)' in caplog.text
    assert 'synthetic provider response' not in caplog.text


def test_failed_sweep_advances_reconciliation_schedule(monkeypatch):
    from concurrent.futures import Future

    now = 100
    attempts = []
    jobs = []
    stopped = False

    class InlineExecutor:
        def submit(self, fn, *args):
            future = Future()
            fn(*args)
            future.set_result(None)
            return future

    def reconcile(**kwargs):
        attempts.append(now)
        raise RuntimeError('synthetic suite failure')

    def run_one():
        nonlocal now, stopped
        jobs.append(now)
        stopped = len(jobs) == 4
        now += 20
        return True

    monkeypatch.setattr(admin_cli, 'reconcile_orders', reconcile)
    monkeypatch.setattr(admin_cli, 'run_one', run_one)
    monkeypatch.setattr(admin_cli.time, 'monotonic', lambda: now)
    count = admin_cli._run_queue(True, 100, 3, lambda: stopped, lambda _: None, InlineExecutor())
    assert count == 4 and jobs == [100, 120, 140, 160]
    assert attempts == [100, 160]


def test_reconciliation_backs_off_each_bad_order_and_keeps_processing_peers(monkeypatch, caplog):
    started_at = utcnow()
    with _RawSessionLocal() as db:
        orders = [Order(user_id='test-user', request_id=name, plan_id='test-plan',
                        snapshot={}, amount=100, duration_days=30, created_at=started_at + timedelta(seconds=index),
                        expires_at=started_at + timedelta(days=1))
                  for index, name in enumerate(('bad-order', 'good-order'))]
        db.add_all(orders)
        db.commit()
        bad_id, good_id = [order.id for order in orders]

    now = started_at
    seen = []
    private_detail = 'synthetic provider response'

    class PaymentGateway:
        def query(self, order):
            seen.append(order.id)
            if order.id == bad_id:
                raise payments.PaymentError(private_detail)
            return {'trade_state': 'NOTPAY'}

    monkeypatch.setattr(payments, 'configured', lambda: True)
    monkeypatch.setattr(subscriptions, 'ensure_pay', PaymentGateway)
    monkeypatch.setattr(admin_cli.m, 'utcnow', lambda: now)
    assert admin_cli.reconcile_orders() == 1
    assert seen == [bad_id, good_id]

    with _RawSessionLocal() as db:
        bad = db.get(Order, bad_id)
        assert (bad.status, bad.reconcile_failures, bad.reconcile_after) == (
            'processing', 1, started_at + timedelta(minutes=2),
        )
        assert db.get(Order, good_id).status == 'unpaid'

    now += timedelta(seconds=60)
    assert admin_cli.reconcile_orders() == 1
    assert seen == [bad_id, good_id, good_id]
    now += timedelta(seconds=60)
    assert admin_cli.reconcile_orders() == 1
    with _RawSessionLocal() as db:
        bad = db.get(Order, bad_id)
        assert bad.reconcile_failures == 2 and bad.reconcile_after == now + timedelta(minutes=4)
    assert private_detail not in caplog.text
