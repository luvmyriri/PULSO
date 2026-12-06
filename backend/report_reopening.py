"""Reasoned reopening keeps prior completion immutable and requires fresh work approval."""
import json
from datetime import datetime, timezone

from fastapi import HTTPException
import gov_models as gm
import report_review

EVENT = 'report_reopened'
CLOSED = {'resolved', 'closed_by_citizen'}
TERMINAL_WORK = {'completed', 'cancelled'}


def permitted(user):
    return report_review.permitted(user, 'verify') and not user.invitation_pending


def prior_terminal_work_ids(db, report_id):
    """Only exclude closed work explicitly captured by the latest reopening."""
    record = db.query(gm.AuditLog).filter_by(report_id=report_id, trigger_type=EVENT).order_by(gm.AuditLog.id.desc()).first()
    if not record:
        return []
    try:
        data = json.loads(record.details)
        ids = data['prior_terminal_work_ids']
        if not isinstance(ids, list) or any(type(value) is not int or value < 1 for value in ids):
            raise ValueError('Invalid historical work IDs')
    except (ValueError, TypeError, KeyError):
        raise HTTPException(409, 'Reopening history needs review before new field work can be authorized.') from None
    return ids


def reopen(db, report, user, reason):
    import gov_crud
    if report.status not in CLOSED:
        raise HTTPException(409, 'Only a resolved or resident-confirmed report can be reopened.')
    if db.query(gm.WorkOrder.id).filter(gm.WorkOrder.report_id == report.id,
            gm.WorkOrder.status.notin_(TERMINAL_WORK)).first():
        raise HTTPException(409, 'Review the existing active work before reopening this report.')
    previous = dict(status=report.status,
        review_owner_id=report.review_assigned_to_id,
        citizen_confirmed_at=report.citizen_confirmed_at.isoformat() if report.citizen_confirmed_at else None,
        satisfaction_rating=report.satisfaction_rating, citizen_feedback_note=report.citizen_feedback_note,
        resolution_image_url=report.resolution_image_url)
    previous_work = [id for (id,) in db.query(gm.WorkOrder.id).filter(gm.WorkOrder.report_id == report.id,
        gm.WorkOrder.status.in_(TERMINAL_WORK)).all()]
    # Preserve old feedback/proof in the append-only reopening snapshot; it must
    # not masquerade as confirmation/evidence for the new work cycle.
    report.citizen_confirmed_at = None
    report.satisfaction_rating = None
    report.citizen_feedback_note = None
    report.resolution_image_url = None
    report.review_assigned_to_id = user.id
    report.review_assigned_at = datetime.now(timezone.utc)
    report.review_assignment_mode = 'reopening_review'
    report.review_routing_reason = 'Reopened by an authorized engineering verifier; new work authorization required.'
    gov_crud._sync_report_status(db, report.id, 'pending_approval', user.id, user.role,
        note='Resolved report reopened after engineering review. New field-work authorization is required.')
    gov_crud._append_audit(db, trigger_type=EVENT, report_id=report.id,
        actor_id=user.id, actor_role=user.role,
        action=f'Report {report.ticket_id} reopened; new field-work authorization required',
        details=json.dumps(dict(reason=reason, previous_closure=previous, prior_terminal_work_ids=previous_work)))
    db.flush()
    return dict(id=report.id, ticket_id=report.ticket_id, status=report.status,
        version=report.version, requires_work_authorization=True)
