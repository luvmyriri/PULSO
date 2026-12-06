"""Existing report-to-work contracts, exercised on guarded synthetic PostGIS data."""
from concurrent.futures import ThreadPoolExecutor
from io import BytesIO

from PIL import Image
import pytest

import auth
import gov_models as gm
import models
from sqlalchemy import event
from outbox_worker import deliver_pending
from tests.test_government_workspace import context
from tests.test_resident_government_integration import connected, submit


CHECKS = dict(specifications=True, siteCleared=True, qualityTested=True, photoVerified=True)


def proof():
    stream=BytesIO()
    Image.new('RGB',(24,24),'gray').save(stream,format='PNG')
    return ('SAMPLE-proof.png',stream.getvalue(),'image/png')


@pytest.fixture
def awaiting(context):
    client,sessions,tokens=context
    with sessions() as db:
        report=db.get(models.Report,1)
        report.status='in_progress'
        db.add(gm.WorkOrder(id=501,wo_number='SAMPLE-ACCEPTANCE-501',title='SAMPLE repair',
            report_id=1,assigned_to_id=4,assigned_by_id=1,status='completed_pending_review',
            district_id=1,barangay_id=1))
        db.commit()
        version=report.version
    body=dict(passed=True,notes='SAMPLE independent repair inspection',checklist_results=CHECKS)
    headers={**tokens['inspector'],'If-Match':str(version),'Idempotency-Key':'sample-inspection-501'}
    return client,sessions,tokens,body,headers


def test_verification_retry_replays_one_json_receipt_and_one_outcome(awaiting):
    client,sessions,tokens,body,headers=awaiting
    with ThreadPoolExecutor(max_workers=2) as pool:
        responses=list(pool.map(lambda _:client.post('/api/gov/work-orders/501/verify',json=body,headers=headers),range(2)))
    assert [r.status_code for r in responses]==[200,200]
    assert responses[0].json()==responses[1].json()
    assert responses[0].json()['work_order']['status']=='completed'
    conflict=client.post('/api/gov/work-orders/501/verify',json={**body,'passed':False},headers=headers)
    assert conflict.status_code==409
    with sessions() as db:
        assert db.query(gm.WorkOrderInspection).count()==1
        assert db.query(models.ReportResolutionEvent).count()==1
        receipt=db.query(gm.CommandReceipt).one()
        assert receipt.result_json==responses[0].json()
        assert db.query(gm.OutboxEvent).filter_by(event_type='resident_in_app_notification').count()==1


def test_receipt_failure_rolls_back_the_decision_history_learning_and_notice(awaiting,monkeypatch):
    client,sessions,tokens,body,headers=awaiting
    def fail(*args,**kwargs):
        raise RuntimeError('SAMPLE receipt storage failure')
    monkeypatch.setattr('command_integrity.record_receipt',fail)
    with pytest.raises(RuntimeError,match='SAMPLE receipt storage failure'):
        client.post('/api/gov/work-orders/501/verify',json=body,headers=headers)
    with sessions() as db:
        assert db.get(gm.WorkOrder,501).status=='completed_pending_review'
        assert db.get(models.Report,1).status=='in_progress'
        assert db.get(models.Report,1).version==int(headers['If-Match'])
        assert db.query(gm.WorkOrderInspection).count()==0
        assert db.query(models.ReportResolutionEvent).count()==0
        assert db.query(gm.ProcessTimeline).count()==0
        assert db.query(gm.AuditLog).count()==0
        assert db.query(gm.OutboxEvent).count()==0


def test_retry_key_cannot_replay_a_different_work_orders_decision(awaiting):
    client,sessions,tokens,body,headers=awaiting
    with sessions() as db:
        db.add(gm.WorkOrder(id=502,wo_number='SAMPLE-ACCEPTANCE-502',title='SAMPLE second repair',
            report_id=1,assigned_to_id=4,assigned_by_id=1,status='completed_pending_review',district_id=1,barangay_id=1))
        db.commit()
    first=client.post('/api/gov/work-orders/501/verify',json=body,headers=headers)
    assert first.status_code==200,first.text
    collision=client.post('/api/gov/work-orders/502/verify',json=body,headers=headers)
    assert collision.status_code==409,collision.text
    with sessions() as db:
        assert db.get(gm.WorkOrder,502).status=='completed_pending_review'
        assert db.get(models.Report,1).status=='in_progress'
        assert db.query(gm.WorkOrderInspection).count()==1
        assert db.query(models.ReportResolutionEvent).count()==0


def test_concurrent_linked_work_reviews_record_one_final_report_resolution(awaiting):
    client,sessions,tokens,body,headers=awaiting
    with sessions() as db:
        db.add(gm.WorkOrder(id=502,wo_number='SAMPLE-ACCEPTANCE-502',title='SAMPLE second repair',
            report_id=1,assigned_to_id=4,assigned_by_id=1,status='completed_pending_review',district_id=1,barangay_id=1))
        db.commit()
    def inspect(work_id):
        return client.post(f'/api/gov/work-orders/{work_id}/verify',json=body,
            headers={**tokens['inspector'],'Idempotency-Key':f'sample-review-work-{work_id}'})
    with ThreadPoolExecutor(max_workers=2) as pool:
        responses=list(pool.map(inspect,(501,502)))
    assert [r.status_code for r in responses]==[200,200]
    with sessions() as db:
        assert db.get(models.Report,1).status=='resolved'
        assert db.query(gm.WorkOrderInspection).count()==2
        assert db.query(models.ReportResolutionEvent).count()==1
        assert db.query(gm.CommandReceipt).count()==2


def test_committed_completion_notice_recovers_after_worker_storage_failure(awaiting):
    client,sessions,tokens,body,headers=awaiting
    response=client.post('/api/gov/work-orders/501/verify',json=body,headers=headers)
    assert response.status_code==200,response.text
    def fail_notification_write(db,flush_context,instances):
        if any(isinstance(row,models.Notification) for row in db.new):
            raise RuntimeError('SAMPLE notification storage outage')
    with sessions() as db:
        event.listen(db,'before_flush',fail_notification_write)
        try:
            assert deliver_pending(db)==0
        finally:
            event.remove(db,'before_flush',fail_notification_write)
        queued=db.query(gm.OutboxEvent).one()
        assert queued.status=='pending' and queued.attempts==1
        assert db.query(models.Notification).filter_by(resident_id=100).count()==0
        assert db.get(models.Report,1).status=='resolved'
        assert deliver_pending(db)==1
        assert deliver_pending(db)==0
        assert db.query(models.Notification).filter_by(resident_id=100).count()==1
        assert db.query(gm.WorkOrderInspection).count()==1


@pytest.mark.parametrize('needs_rework',[False,True])
def test_actual_resident_intake_to_independent_closure_and_private_notification(connected,monkeypatch,tmp_path,needs_rework):
    client,sessions,tokens,uploads=connected
    monkeypatch.chdir(tmp_path)
    with sessions() as db:
        db.add_all([
            models.Official(id=3,full_name='SAMPLE inspector',email='inspector@test.invalid',role='building_inspector',is_active=True,primary_jurisdiction=[3]),
            models.Official(id=4,full_name='SAMPLE field worker',email='field@test.invalid',role='field_worker',is_active=True,primary_jurisdiction=[3]),
            models.Official(id=7,full_name='SAMPLE preliminary engineer',email='preliminary@test.invalid',role='project_engineer',is_active=True,primary_jurisdiction=[3]),
            models.Resident(id=102,full_name='SAMPLE unrelated resident',email='other@test.invalid',is_active=True,is_verified=True),
        ])
        db.commit()
    for name in ('inspector','field','other','preliminary'):
        tokens[name]={'Authorization':'Bearer '+auth.create_access_token({'sub':name+'@test.invalid'})}
    current=client.get('/api/gov/report-review/availability/me',headers=tokens['preliminary'])
    assert current.status_code==200,current.text
    available=client.patch('/api/gov/report-review/availability/me',headers=tokens['preliminary'],json={
        'state':'available','capacity':5,'expected_version':current.json()['version']})
    assert available.status_code==200,available.text
    created=submit(client,tokens['resident'],categories='["Roads & Bridges","Drainage & Flooding"]')
    assert created.status_code==201,created.text
    report_id=created.json()['id']
    def docket():
        response=client.get(f'/api/gov/reports/{report_id}/docket',headers=tokens['chief'])
        assert response.status_code==200,response.text
        return response.json()['report']
    assert client.get(f'/api/gov/reports/{report_id}/docket',headers=tokens['chief']).json()['review_operations']['review_owner_id']==7
    handoff=client.post(f'/api/gov/report-review/{report_id}/submit-engineering',headers=tokens['preliminary'],json={
        'expected_version':docket()['version'],'reason':'SAMPLE intake checked for engineering review'})
    assert handoff.status_code==200,handoff.text
    verified=client.patch(f'/api/reports/{report_id}/status',headers={**tokens['chief'],'If-Match':str(docket()['version'])},
        json={'status':'pending_approval','public_content_reviewed':True})
    assert verified.status_code==200,verified.text
    approved=client.post(f'/api/gov/reports/{report_id}/approve-for-work',headers={**tokens['chief'],'If-Match':str(docket()['version'])},
        json={'reason':'SAMPLE reviewed field repair authorization'})
    assert approved.status_code==200,approved.text
    dispatched=client.post('/api/gov/work-orders',headers={**tokens['chief'],'If-Match':str(docket()['version']),'Idempotency-Key':'sample-lifecycle-dispatch'},
        json={'title':'SAMPLE road and drainage repair','description':'SAMPLE authorized field repair scope','report_id':report_id,'assigned_to_id':4})
    assert dispatched.status_code==200,dispatched.text
    work_id=dispatched.json()['id']
    for cycle in range(2 if needs_rework else 1):
        started=client.patch(f'/api/gov/agents/work-orders/{work_id}/status',headers=tokens['field'],json={'status':'in_progress'})
        assert started.status_code==200,started.text
        completed=client.post(f'/api/gov/work-orders/{work_id}/completion-evidence',headers=tokens['field'],
            data={'notes':'SAMPLE completed field repair evidence'},files={'image':proof()})
        assert completed.status_code==200,completed.text
        assert docket()['status']=='in_progress'
        evidence=completed.json()['image_url']
        assert client.get(evidence,headers=tokens['inspector']).status_code==200
        for headers in ({},tokens['resident'],tokens['other']):
            assert client.get(evidence,headers=headers).status_code in (401,403)
        passed=not needs_rework or cycle==1
        inspection=client.post(f'/api/gov/work-orders/{work_id}/verify',headers={**tokens['inspector'],
            'If-Match':str(docket()['version']),'Idempotency-Key':f'sample-lifecycle-inspection-{cycle}'},
            json={'passed':passed,'notes':'SAMPLE independent inspection findings','checklist_results':CHECKS})
        assert inspection.status_code==200,inspection.text
        assert inspection.json()['work_order']['status']==('completed' if passed else 'rework_required')
        assert docket()['status']==('resolved' if passed else 'in_progress')
    with sessions() as db:
        assert db.query(models.Report).count()==1
        assert db.get(models.Report,report_id).categories==['Roads & Bridges','Drainage & Flooding']
        assert db.query(models.ReportResolutionEvent).filter_by(report_id=report_id,kind='verified').count()==1
        deliver_pending(db)
        notice_ids={n.id for n in db.query(models.Notification).filter_by(resident_id=101).all()}
        assert notice_ids
        assert all(n.target_url==f'/dashboard?tab=reports&reportId={report_id}'
                   for n in db.query(models.Notification).filter(models.Notification.id.in_(notice_ids)))
        assert deliver_pending(db)==0
        assert {n.id for n in db.query(models.Notification).filter_by(resident_id=101).all()}==notice_ids
        assert db.query(models.Notification).filter_by(resident_id=102).count()==0
    assert client.get(f'/api/reports/{report_id}/timeline',headers=tokens['other']).status_code==403
    confirmed=client.post(f'/api/reports/{report_id}/confirm',headers=tokens['resident'],json={'rating':5})
    assert confirmed.status_code==200,confirmed.text
    assert confirmed.json()['status']=='closed_by_citizen'
