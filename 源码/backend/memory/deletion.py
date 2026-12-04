"""Hard deletion of persisted account and companionship data."""
from sqlalchemy import Text, cast, delete, func, null, or_, select, update
from sqlalchemy.orm import Session

from memory import models as m
from memory.b07_models import ActivationCode, Audit, CommunityBlock, CommunityReport, Operation
from memory.db import Base
from memory.media_cleanup import queue_media_deletion


def _media_keys(db: Session, user_id: str, companion_id: str | None = None) -> set[str]:
    keys = set()
    for model, columns in (
        (m.PhotoMemory, (m.PhotoMemory.photo_key,)),
        (m.ItemMemory, (m.ItemMemory.original_key, m.ItemMemory.cutout_key)),
    ):
        query = select(*columns).where(model.user_id == user_id)
        if companion_id is not None:
            query = query.where(model.companion_id == companion_id)
        keys.update(key for row in db.execute(query) for key in row if key)
    return keys


def _receipt_mentions(subject_id: str):
    return or_(
        func.instr(cast(Operation.result, Text), subject_id) > 0,
        func.instr(cast(Operation.error, Text), subject_id) > 0,
        Operation.resource_id == subject_id,
    )


def _delete_treehole(db: Session, user_id: str, companion_id: str | None = None) -> None:
    letter_filter = m.TreeholeLetter.author_user_id == user_id
    if companion_id is not None:
        letter_filter &= m.TreeholeLetter.companion_id == companion_id
    letters = select(m.TreeholeLetter.id).where(letter_filter)
    reply_filter = m.TreeholeReply.letter_id.in_(letters)
    if companion_id is None:
        reply_filter |= m.TreeholeReply.author_user_id == user_id
    else:
        reply_filter |= (
            (m.TreeholeReply.author_user_id == user_id)
            & (m.TreeholeReply.author_companion_id == companion_id)
        )
    replies = select(m.TreeholeReply.id).where(reply_filter)

    db.execute(delete(CommunityReport).where(or_(
        CommunityReport.letter_id.in_(letters), CommunityReport.reply_id.in_(replies),
    )))
    db.execute(delete(m.TreeholeSeen).where(
        m.TreeholeSeen.kind == "reply_received", m.TreeholeSeen.ref_id.in_(replies),
    ))
    db.execute(delete(m.TreeholeReply).where(reply_filter))
    db.execute(delete(m.TreeholeLetter).where(letter_filter))


def delete_companion(db: Session, companion: m.Companion, state: m.UserState) -> None:
    user_id, companion_id = companion.user_id, companion.id
    media_keys = _media_keys(db, user_id, companion_id)
    _delete_treehole(db, user_id, companion_id)
    db.execute(delete(Operation).where(Operation.user_id == user_id, _receipt_mentions(companion_id)))
    # Cover both the CompanionScoped mixin and models with explicit companion_id
    # columns, including operation receipts and queued jobs.
    for table in reversed(Base.metadata.sorted_tables):
        if "companion_id" in table.c and "user_id" in table.c:
            db.execute(table.delete().where(table.c.companion_id == companion_id, table.c.user_id == user_id))

    if state.current_companion_id == companion_id:
        newest = select(m.Companion.id).where(
            m.Companion.user_id == user_id, m.Companion.id != companion_id,
        ).order_by(m.Companion.started_at.desc(), m.Companion.created_at.desc(), m.Companion.id.desc())
        state.current_companion_id = db.scalar(newest.limit(1))
        if state.current_companion_id is None:
            # The startup migration can rebuild a companion from nonempty legacy fields.
            for field in m.LEGACY_COMPANION_STATE_FIELDS:
                setattr(state, field, "active" if field == "ending_stage" else None)

    db.delete(companion)
    db.flush()  # The archive endpoint builds its new state in this transaction.
    queue_media_deletion(db, media_keys)


def delete_account(db: Session, user_id: str) -> None:
    media_keys = _media_keys(db, user_id)
    _delete_treehole(db, user_id)
    admins = select(m.User.id).where(m.User.role == "admin")
    db.execute(update(Operation).where(
        Operation.user_id.in_(admins), _receipt_mentions(user_id),
    ).values(result=null(), error=null(), resource_id=None))
    db.execute(delete(CommunityBlock).where(CommunityBlock.blocked_user_id == user_id))
    db.execute(delete(Audit).where(or_(Audit.actor_id == user_id, Audit.target_id == user_id)))
    db.execute(delete(m.ActivationRedemption).where(m.ActivationRedemption.used_by == user_id))
    # Preserve one-time use of issued codes while removing account attribution.
    db.execute(update(ActivationCode).where(ActivationCode.used_by == user_id).values(
        used_by=None, entitlement_expires_at=None,
    ))
    for table in reversed(Base.metadata.sorted_tables):
        if "user_id" in table.c:
            db.execute(table.delete().where(table.c.user_id == user_id))
    db.delete(db.get(m.User, user_id))
    queue_media_deletion(db, media_keys)
