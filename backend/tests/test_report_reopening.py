"""Approved verifier-only reopening, with history preservation and fresh field work."""
from concurrent.futures import ThreadPoolExecutor
import json
import pytest

import gov_models as gm
import models
from tests.test_government_lifecycle_acceptance import awaiting, CHECKS, proof
from tests.test_government_workspace import context


PATH='/api/gov/report-review/1/reopen'


@pytest.fixture
def closed(awaiting):
    client,sessions,tokens,body,headers=awaiting
    with sessions() as db:
        db.add(gm.InfrastructureAsset(asset_id='SAMPLE-REOPEN-ROAD',asset_name='SAMPLE road',category='Roads',barangay_id=1))
        db.flush()
        db.get(gm.WorkOrder,501).asset_id='SAMPLE-REOPEN-ROAD'
        db.commit()
    response=client.post('/api/gov/work-orders/501/verify',json=body,headers=headers)
    assert response.status_code==200,response.text
    with sessions() as db:
        version=db.get(models.Report,1).version
    return client,sessions,tokens,dict(expected_version=version,reason='SAMPLE recurring road damage after closure')


def test_reopening_preserves_old_proof_invalidates_learning_and_requires_new_work_authorization(closed,monkeypatch,tmp_path):
    client,sessions,tokens,body=closed
    monkeypatch.chdir(tmp_path)
    headers={**tokens['chief'],'Idempotency-Key':'sample-reopening-first-cycle'}
    with sessions() as db:
        old_work=db.get(gm.WorkOrder,501)
        old_completed=old_work.completed_date
        old_inspection=db.query(gm.WorkOrderInspection).one().id
        db.add(gm.WorkOrder(id=502,wo_number='SAMPLE-OLD-CANCELLED',title='SAMPLE cancelled old task',
            report_id=1,status='cancelled',district_id=1,barangay_id=1))
        db.commit()
    response=client.post(PATH,json=body,headers=headers)
    assert response.status_code==200,response.text
    reopened=response.json()
    assert reopened['status']=='pending_approval' and reopened['requires_work_authorization'] is True
    assert client.post(PATH,json=body,headers=headers).json()==reopened
    assert client.post(PATH,json={**body,'reason':'SAMPLE different justification'},headers=headers).status_code==409
    with sessions() as db:
        report=db.get(models.Report,1)
        assert report.version==reopened['version'] and report.review_assigned_to_id==1
        assert db.get(gm.WorkOrder,501).status=='completed'
        assert db.get(gm.WorkOrder,501).completed_date==old_completed
        assert db.get(gm.WorkOrderInspection,old_inspection).passed is True
        assert [event.kind for event in db.query(models.ReportResolutionEvent).order_by(models.ReportResolutionEvent.id)]==['verified','invalidated']
        assert db.query(gm.AuditLog).filter_by(trigger_type='report_reopened').count()==1
    work_payload=dict(title='SAMPLE follow-up repair',description='SAMPLE newly authorized repair scope',report_id=1,assigned_to_id=4,asset_id='SAMPLE-REOPEN-ROAD')
    assert client.post('/api/gov/work-orders',json=work_payload,headers=tokens['chief']).status_code==409
    approved=client.post('/api/gov/reports/1/approve-for-work',json={'reason':'SAMPLE renewed engineering work authorization'},
        headers={**tokens['chief'],'If-Match':str(reopened['version'])})
    assert approved.status_code==200,approved.text
    created=client.post('/api/gov/work-orders',json=work_payload,headers={**tokens['chief'],
        'If-Match':str(approved.json()['version']),'Idempotency-Key':'sample-new-work-after-reopen'})
    assert created.status_code==200,created.text
    new_id=created.json()['id']
    assert new_id!=501
    assert client.post('/api/gov/work-orders',json=work_payload,headers=tokens['chief']).status_code==409
    started=client.patch(f'/api/gov/agents/work-orders/{new_id}/status',json={'status':'in_progress'},headers=tokens['field'])
    assert started.status_code==200,started.text
    evidence=client.post(f'/api/gov/work-orders/{new_id}/completion-evidence',headers=tokens['field'],
        data={'notes':'SAMPLE new-cycle completion evidence'},files={'image':proof()})
    assert evidence.status_code==200,evidence.text
    verified=client.post(f'/api/gov/work-orders/{new_id}/verify',headers=tokens['inspector'],
        json=dict(passed=True,notes='SAMPLE fresh independent inspection',checklist_results=CHECKS))
    assert verified.status_code==200,verified.text
    with sessions() as db:
        assert db.get(models.Report,1).status=='resolved'
        events=db.query(models.ReportResolutionEvent).order_by(models.ReportResolutionEvent.id).all()
        assert [e.kind for e in events]==['verified','invalidated','verified']
        assert events[0].inspection_id==old_inspection and events[2].inspection_id!=old_inspection
        assert db.query(gm.WorkOrder).filter_by(report_id=1,status='completed').count()==2
        assert db.query(gm.MaintenanceHistory).filter_by(asset_id='SAMPLE-REOPEN-ROAD').count()==2


@pytest.mark.parametrize('actor',['chief','inspector','platform'])
def test_existing_authorized_verifiers_can_reopen_in_scope(closed,actor):
    client,sessions,tokens,body=closed
    response=client.post(PATH,json=body,headers=tokens[actor])
    assert response.status_code==200,response.text


def test_resident_confirmed_feedback_is_archived_before_new_cycle(closed):
    client,sessions,tokens,body=closed
    confirmed=client.post('/api/reports/1/confirm',json={'rating':4,'note':'SAMPLE original feedback'},headers=tokens['owner'])
    assert confirmed.status_code==200,confirmed.text
    response=client.post(PATH,json={**body,'expected_version':confirmed.json()['version']},headers=tokens['chief'])
    assert response.status_code==200,response.text
    with sessions() as db:
        report=db.get(models.Report,1)
        assert report.citizen_confirmed_at is None and report.satisfaction_rating is None and report.citizen_feedback_note is None
        snapshot=json.loads(db.query(gm.AuditLog).filter_by(trigger_type='report_reopened').one().details)['previous_closure']
        assert snapshot['status']=='closed_by_citizen' and snapshot['satisfaction_rating']==4
        assert snapshot['citizen_feedback_note']=='SAMPLE original feedback' and snapshot['citizen_confirmed_at']
    assert client.post('/api/reports/1/confirm',json={'rating':5},headers=tokens['owner']).status_code==409


def test_completed_work_cannot_be_bypassed_without_a_recorded_reopening(closed):
    client,sessions,tokens,body=closed
    with sessions() as db:
        # Synthetic inconsistent legacy state must not authorize another work order.
        db.get(models.Report,1).status='approved_internal'
        db.commit()
    response=client.post('/api/gov/work-orders',headers=tokens['chief'],json={
        'title':'SAMPLE duplicate repair','description':'SAMPLE unintended second work order','report_id':1,'assigned_to_id':4})
    assert response.status_code==409,response.text
    with sessions() as db:
        assert db.query(gm.WorkOrder).filter_by(report_id=1).count()==1


def test_reopening_refuses_inconsistent_active_work(closed):
    client,sessions,tokens,body=closed
    with sessions() as db:
        db.add(gm.WorkOrder(id=502,wo_number='SAMPLE-UNFINISHED',title='SAMPLE inconsistent active task',
            report_id=1,status='in_progress',district_id=1,barangay_id=1))
        db.commit()
    response=client.post(PATH,json=body,headers=tokens['chief'])
    assert response.status_code==409,response.text
    with sessions() as db:
        assert db.get(models.Report,1).status=='resolved'
        assert db.query(models.ReportResolutionEvent).count()==1


@pytest.mark.parametrize('actor',['owner','clerk','field','other'])
def test_reopening_rejects_residents_and_staff_without_verifier_authority(closed,actor):
    client,sessions,tokens,body=closed
    assert client.post(PATH,json=body,headers=tokens[actor]).status_code==403
    with sessions() as db:
        assert db.get(models.Report,1).status=='resolved'
        assert db.query(gm.AuditLog).filter_by(trigger_type='report_reopened').count()==0


@pytest.mark.parametrize('restriction',['scope','explicit_denial','module_denial','inactive'])
def test_reopening_respects_scope_and_current_verifier_grants(closed,restriction):
    client,sessions,tokens,body=closed
    with sessions() as db:
        chief=db.get(models.Official,1)
        if restriction=='scope': chief.primary_jurisdiction=[2]
        elif restriction=='inactive': chief.is_active=False
        else:
            capabilities={'report_review':['verify'],'reports':[]} if restriction=='module_denial' else {'report_review':[]}
            role=models.SystemRole(name='SAMPLE denied verifier',capabilities=capabilities)
            db.add(role);db.flush();chief.role_id=role.id
        db.commit()
    assert client.post(PATH,json=body,headers=tokens['chief']).status_code in (401,403)


def test_reopening_requires_current_version_reason_and_terminal_state(closed):
    client,sessions,tokens,body=closed
    assert client.post(PATH,json={**body,'expected_version':body['expected_version']+1},headers=tokens['chief']).status_code==409
    assert client.post(PATH,json={**body,'reason':'          '},headers=tokens['chief']).status_code==422
    assert client.post(PATH,json={'reason':body['reason']},headers=tokens['chief']).status_code==422
    assert client.post(PATH,json=body).status_code in (401,403)
    with sessions() as db:
        db.get(models.Report,1).status='pending'
        db.commit();version=db.get(models.Report,1).version
    assert client.post(PATH,json={**body,'expected_version':version},headers=tokens['chief']).status_code==409


def test_concurrent_reopening_replays_once_and_receipt_failure_rolls_back(closed,monkeypatch):
    client,sessions,tokens,body=closed
    def fail(*args,**kwargs): raise RuntimeError('SAMPLE reopen receipt failure')
    with monkeypatch.context() as patch:
        patch.setattr('command_integrity.record_receipt',fail)
        with pytest.raises(RuntimeError,match='SAMPLE reopen receipt failure'):
            client.post(PATH,json=body,headers={**tokens['chief'],'Idempotency-Key':'sample-reopen-storage-fail'})
    with sessions() as db:
        assert db.get(models.Report,1).status=='resolved'
        assert db.query(models.ReportResolutionEvent).count()==1
        assert db.query(gm.AuditLog).filter_by(trigger_type='report_reopened').count()==0
    def request(_):
        return client.post(PATH,json=body,headers={**tokens['chief'],'Idempotency-Key':'sample-concurrent-reopening'})
    with ThreadPoolExecutor(max_workers=2) as pool:
        responses=list(pool.map(request,range(2)))
    assert [r.status_code for r in responses]==[200,200]
    assert responses[0].json()==responses[1].json()
    with sessions() as db:
        assert db.query(gm.AuditLog).filter_by(trigger_type='report_reopened').count()==1
        assert db.query(models.ReportResolutionEvent).count()==2
