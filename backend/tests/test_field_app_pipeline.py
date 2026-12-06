"""End-to-end tests for PULSO Field mobile worker APIs and pipeline alignment."""
import json
from datetime import datetime, timezone
from geoalchemy2.elements import WKTElement
import gov_models as gm
import models
from tests.test_government_workspace import context


def _seed_field_pipeline(sessions):
    with sessions() as db:
        db.get(models.Official, 4).primary_jurisdiction = [1]
        db.get(models.Official, 5).primary_jurisdiction = [2]

        report = db.get(models.Report, 1)
        report.category = 'Roads & Bridges'
        report.categories = ['Roads & Bridges', 'Drainage & Flooding']
        report.location_lat = 14.7560
        report.location_lng = 121.0440
        report.location_string = 'Camarin Road, Barangay 174'
        report.status = 'in_progress'

        asset_in_scope = gm.InfrastructureAsset(
            asset_id='CAL-DR-168',
            asset_name='Deparo Main Drainage Interceptor',
            category='Drainage',
            barangay_id=1,
            barangay='168',
            condition_score=44.0,
            registry_status='verified',
            status='maintenance_needed',
            geom=WKTElement('POINT(121.0445 14.7565)', srid=4326),
            gps_coordinates={'type': 'Point', 'coordinates': [121.0445, 14.7565]},
        )
        asset_other_district = gm.InfrastructureAsset(
            asset_id='CAL-RD-999',
            asset_name='South Caloocan Avenue',
            category='Roads',
            barangay_id=2,
            barangay='99',
            condition_score=72.0,
            registry_status='verified',
            status='operational',
            geom=WKTElement('POINT(121.0446 14.7566)', srid=4326),
        )
        db.add_all([asset_in_scope, asset_other_district])
        db.flush()

        wo_rework = gm.WorkOrder(
            wo_number='WO-TEST-101',
            title='Repair road and clogged drainage inlet',
            description='Two-category dispatch work order',
            report_id=1,
            asset_id='CAL-DR-168',
            assigned_by_id=1,
            assigned_to_id=4,
            district_id=1,
            barangay_id=1,
            wo_type='standard',
            status='rework_required',
            priority='high',
            category='Roads & Bridges',
        )
        wo_preemptive = gm.WorkOrder(
            wo_number='WO-TEST-102',
            title='Preemptive culvert desilting',
            description='Preventive maintenance dispatch without citizen report',
            report_id=None,
            asset_id='CAL-DR-168',
            assigned_by_id=1,
            assigned_to_id=4,
            district_id=1,
            barangay_id=1,
            wo_type='preemptive',
            status='blocked',
            priority='critical',
            category='Drainage',
        )
        db.add_all([wo_rework, wo_preemptive])
        db.flush()

        db.add(
            gm.WorkOrderInspection(
                work_order_id=wo_rework.id,
                inspector_id=3,
                passed=False,
                notes='Clear east culvert grates before resurfacing.',
                inspection_date=datetime.now(timezone.utc),
            )
        )
        db.add(
            gm.WorkOrderUpdate(
                work_order_id=wo_rework.id,
                official_id=4,
                previous_status='assigned',
                new_status='in_progress',
                comment='Arrived on site with crew.',
            )
        )
        db.add(
            gm.WorkOrderBlocker(
                work_order_id=wo_preemptive.id,
                reason_code='materials',
                delay_days=1.5,
                notes='Waiting for precast concrete covers',
                blocked_by_id=4,
                is_resolved=False,
            )
        )
        db.commit()
        return wo_rework.id, wo_preemptive.id


def test_my_work_orders_returns_enriched_report_asset_blocker_inspection_and_updates(context):
    client, sessions, tokens = context
    wo_rework_id, wo_preemptive_id = _seed_field_pipeline(sessions)

    res = client.get('/api/gov/agents/my-work-orders?status=all', headers=tokens['field'])
    assert res.status_code == 200, res.text
    rows = {row['id']: row for row in res.json()}
    assert set(rows) == {wo_rework_id, wo_preemptive_id}

    rework = rows[wo_rework_id]
    assert rework['categories'] == ['Roads & Bridges', 'Drainage & Flooding']
    assert rework['report_ticket_id'] == 'FAKE-REPORT-1'
    assert rework['asset_id'] == 'CAL-DR-168'
    assert rework['asset_condition_score'] == 44.0
    assert rework['latest_inspection']['passed'] is False
    assert 'east culvert grates' in rework['latest_inspection']['notes']
    assert len(rework['updates']) == 1
    assert rework['updates'][0]['comment'] == 'Arrived on site with crew.'

    preemptive = rows[wo_preemptive_id]
    assert preemptive['wo_type'] == 'preemptive'
    assert preemptive['location_lat'] == 14.7565
    assert preemptive['location_lng'] == 121.0445
    assert preemptive['active_blocker']['reason_code'] == 'materials'
    assert preemptive['active_blocker']['delay_days'] == 1.5


def test_nearby_assets_respects_district_scope_and_distance(context):
    client, sessions, tokens = context
    _seed_field_pipeline(sessions)

    res = client.get(
        '/api/gov/agents/nearby-assets?latitude=14.7560&longitude=121.0440&radius_m=800',
        headers=tokens['field'],
    )
    assert res.status_code == 200, res.text
    ids = [item['asset_id'] for item in res.json()['items']]
    assert ids == ['CAL-DR-168']


def test_field_report_supports_multi_categories_and_asset_observation(context):
    client, sessions, tokens = context
    wo_rework_id, _ = _seed_field_pipeline(sessions)

    too_many = client.post(
        '/api/gov/agents/field-report',
        headers=tokens['field'],
        data={
            'categories': json.dumps([
                'Roads & Bridges',
                'Drainage & Flooding',
                'Street Lighting',
                'Water Pipeline',
            ]),
            'description': 'Multiple issues observed across intersection during site check.',
            'latitude': '14.7565',
            'longitude': '121.0445',
        },
    )
    assert too_many.status_code == 422, too_many.text

    ok = client.post(
        '/api/gov/agents/field-report',
        headers=tokens['field'],
        data={
            'categories': json.dumps(['Roads & Bridges', 'Drainage & Flooding', 'Street Lighting']),
            'description': 'Collapsed gutter cover, dark lamp post, and asphalt crack observed.',
            'latitude': '14.7565',
            'longitude': '121.0445',
            'accuracy_m': '12.5',
            'severity': 'high',
            'work_order_id': str(wo_rework_id),
            'asset_id': 'CAL-DR-168',
            'site_visibility': 'visible',
            'asset_condition': 'defect_observed',
        },
    )
    assert ok.status_code == 200, ok.text
    payload = ok.json()
    assert payload['success'] is True
    assert payload['categories'] == ['Roads & Bridges', 'Drainage & Flooding', 'Street Lighting']
    assert payload['ticket_id']
    assert payload['asset_id'] == 'CAL-DR-168'
    assert payload['asset_observation_id']

    with sessions() as db:
        rep = db.get(models.Report, payload['report_id'])
        assert rep.category == 'Roads & Bridges'
        assert rep.categories == ['Roads & Bridges', 'Drainage & Flooding', 'Street Lighting']
        assert rep.submitted_urgency == 'high'
        obs = db.query(models.ReportObservation).filter_by(report_id=rep.id).all()
        assert len(obs) == 1
        assert obs[0].categories == ['Roads & Bridges', 'Drainage & Flooding', 'Street Lighting']
        field_obs = db.get(gm.AssetFieldObservation, payload['asset_observation_id'])
        assert field_obs is not None
        assert field_obs.asset_id == 'CAL-DR-168'
        assert field_obs.source_report_id == rep.id
        assert field_obs.visibility == 'visible'
        assert field_obs.condition == 'defect_observed'
        assert field_obs.review_status == 'pending'
