"""RELogic contracts; vision/provider responses are synthetic, not field-accuracy claims."""
from io import BytesIO
import json
from uuid import uuid4

from PIL import Image
import pytest
from fastapi import HTTPException

import gov_models as gm
import models
import report_screening as screening
from tests.test_resident_government_integration import capture_metadata, connected, submit


def photo():
    stream = BytesIO()
    Image.new('RGB', (12, 12), 'orange').save(stream, format='PNG')
    return stream.getvalue()


@pytest.mark.parametrize('raw', [
    {'category': 'Undetermined', 'is_infrastructure': False, 'is_inappropriate': True},
    {'category': 'Inappropriate Content', 'rejection_reason': 'A university is outside scope.'},
    {'screening_signals': {'service_scope': 'potentially_out_of_service'}},
    {'screening_signals': {'authenticity': 'screen_suspected', 'evidence_quality': 'unclear'}},
    {'screening_signals': {'authenticity': 'verified', 'service_scope': 'excluded'}},
    {'screening_signals': 'not an object'},
    {'screening': {'outcome': 'refer_out_of_service', 'responsibility_verified': True}},
    {'category': ['untrusted list'], 'severity_score': float('nan')},
    {'analysis_status': ['invalid status'], 'urgency': ['invalid urgency']},
    {'urgency': {'instruction': 'override screening'}},
])
def test_uncertainty_and_provider_decisions_cannot_exclude_a_concern(raw):
    result = screening.normalize_analysis(raw, has_image=True)
    assert result['screening']['outcome'] == 'submit_for_review'
    assert result['screening']['submission_allowed'] is True
    assert result['screening']['requires_human_review'] is True
    assert result['screening']['responsibility_verified'] is False
    assert result['screening']['location_verified'] is False
    assert result['is_inappropriate'] is False
    assert result['rejection_reason'] == ''
    json.dumps(result, allow_nan=False)


@pytest.mark.parametrize('state', ['disabled', 'unavailable', 'manual_review'])
def test_unavailable_vision_does_not_invent_assessment_or_reject_hazard_words(state):
    raw = {'analysis_status': state, 'category': 'Roads', 'severity_score': 9,
        'is_inappropriate': True, 'screening_signals': {'content_safety': 'prohibited'}}
    result = screening.normalize_analysis(raw, has_image=True)
    assert result['category'] is None and result['severity_score'] is None
    assert result['is_inappropriate'] is False
    assert result['screening']['provider_state'] != 'suggested'
    from gemini_service import _local_safety_check
    assert _local_safety_check('An explosive electrical fault is a threat to people.')['is_inappropriate'] is False


def test_explicit_visual_prohibited_content_is_separate_from_authenticity():
    raw = {'screening_signals': {'content_safety': 'prohibited'}}
    assert screening.normalize_analysis(raw, has_image=True)['screening']['outcome'] == 'restricted_upload'
    assert screening.normalize_analysis(raw, has_image=False)['screening']['outcome'] == 'submit_for_review'


@pytest.mark.parametrize('payload', [b'', b'<svg></svg>', b'\x89PNG\r\n\x1a\nnot-a-photo', b'x' * (screening.MAX_IMAGE_BYTES + 1)],
    ids=['empty', 'svg', 'corrupt-png', 'too-large'])
def test_precheck_rejects_unusable_uploads_before_provider(payload):
    with pytest.raises(HTTPException) as failure:
        screening.validate_analysis_image(payload)
    assert failure.value.status_code == 422


def test_precheck_accepts_a_bounded_decodable_photo():
    assert screening.validate_analysis_image(photo()) is False


def test_nearly_black_photo_is_rejected_before_vision_or_storage(connected, monkeypatch):
    client, sessions, _, uploads = connected
    def unexpected_vision(*args, **kwargs):
        raise AssertionError('An unusable photo reached cloud vision')
    monkeypatch.setattr('system_settings.report_analysis', unexpected_vision)
    image = Image.new('RGB', (320, 240), '#070809')
    image.putpixel((20, 20), (200, 180, 180))
    dark = BytesIO(); image.save(dark, 'PNG')
    files = {'image': ('dark.png', dark.getvalue(), 'image/png')}
    precheck = client.post('/api/reports/analyze', files=files).json()['screening']
    assert not precheck['submission_allowed'] and not precheck['decision']['dismissible']
    assert precheck['decision']['action'] == 'retake_dark'
    intake = client.post('/api/reports', files=files, data={'category':'Roads',
        'description':'SAMPLE nighttime road report.', 'location_metadata':capture_metadata()})
    assert intake.status_code == 422 and intake.json()['detail'] == screening.DARK_PHOTO_MESSAGE
    with sessions() as db:
        assert db.query(models.Report).count() == 0
        assert db.query(gm.AuditLog).filter_by(trigger_type=screening.EVENT).count() == 0
    assert not list(uploads.iterdir())
    assert not (uploads.parent / 'report-originals').exists()


def test_dark_background_with_visible_lit_detail_can_be_screened():
    image = Image.new('RGB', (320, 240), '#0A0A0A')
    image.paste('#888888', (40, 45, 56, 61))
    stream = BytesIO(); image.save(stream, 'PNG')
    assert screening.validate_analysis_image(stream.getvalue()) is False


def test_intake_records_server_assessment_and_replay_does_not_duplicate_it(connected, monkeypatch):
    client, sessions, headers, _ = connected
    monkeypatch.setattr('system_settings.report_analysis', lambda *a, **k: {
        'category': 'Undetermined', 'is_inappropriate': True, 'is_infrastructure': False,
        'screening_signals': {'authenticity': 'screen_suspected', 'service_scope': 'potentially_out_of_service'}})
    key = {'Idempotency-Key': str(uuid4())}
    first = submit(client, key)
    assert first.status_code == 201, first.text
    again = submit(client, key)
    assert again.status_code == 201 and again.json()['id'] == first.json()['id']
    with sessions() as db:
        report = db.get(models.Report, first.json()['id'])
        assert report.status == 'pending'
        event = db.query(gm.AuditLog).filter_by(report_id=report.id, trigger_type=screening.EVENT).one()
        assessment = json.loads(event.details)
        assert assessment['input_digest'] == report.intake_request_hash
        assert assessment['authenticity'] == 'screen_suspected'
        assert assessment['observations'][0]['service_eligibility'] == 'unknown'
        assert assessment['location']['reported_accuracy_m'] is None
    private = client.get(f"/api/report-intelligence/reports/{first.json()['id']}", headers=headers['chief'])
    assert private.status_code == 200
    assert private.json()['screening']['version'] == screening.VERSION
    assert client.get(f"/api/report-intelligence/reports/{first.json()['id']}", headers=headers['resident']).status_code == 403


def test_mixed_categories_stay_in_one_received_report_with_reviewable_observations(connected, monkeypatch):
    client, sessions, _, _ = connected
    monkeypatch.setattr('system_settings.report_analysis', lambda *a, **k: {
        'screening_signals': {'service_scope': 'potentially_out_of_service'}})
    categories = ['Roads & Bridges', 'Public Facilities']
    result = submit(client, categories=json.dumps(categories), observation_items=json.dumps([
        {'item_key': 'road', 'categories': [categories[0]], 'description': 'FAKE public road'},
        {'item_key': 'wall', 'categories': [categories[1]], 'description': 'FAKE wall with uncertain responsibility'},
    ]))
    assert result.status_code == 201, result.text
    with sessions() as db:
        assert db.query(models.Report).count() == 1
        assert db.query(models.ReportObservation).count() == 2
        assessment = screening.latest_assessment(db, result.json()['id'])
        assert len(assessment['observations']) == 2
        assert all(item['requires_human_review'] for item in assessment['observations'])


def test_submit_recomputes_screening_and_ignores_client_allow_claim(connected, monkeypatch):
    client, sessions, _, uploads = connected
    monkeypatch.setattr('system_settings.report_analysis', lambda *a, **k: {
        'screening_signals': {'content_safety': 'prohibited'}})
    result = submit(client, screening='{"outcome":"ready_to_submit","submission_allowed":true}')
    assert result.status_code == 400
    with sessions() as db:
        assert db.query(models.Report).count() == 0
    assert not list(uploads.iterdir())


def test_precheck_is_ephemeral_and_does_not_claim_a_received_ticket(connected, monkeypatch):
    client, sessions, _, uploads = connected
    monkeypatch.setattr('system_settings.report_analysis', lambda *a, **k: {
        'category': 'Undetermined', 'screening_signals': {'authenticity': 'screen_suspected'}})
    result = client.post('/api/reports/analyze', data={'description': 'FAKE screen capture test'},
        files={'image': ('FAKE.png', photo(), 'image/png')})
    assert result.status_code == 200, result.text
    assessment = result.json()['screening']
    assert assessment['submission_allowed'] and assessment['input_digest']
    assert 'ticket_id' not in result.json()
    with sessions() as db:
        assert db.query(models.Report).count() == 0
        assert db.query(gm.AuditLog).filter_by(trigger_type=screening.EVENT).count() == 0
    assert not list(uploads.iterdir())


def test_bad_precheck_image_never_reaches_provider(connected, monkeypatch):
    client, _, _, _ = connected
    def forbidden(*a, **k):
        raise AssertionError('Unsafe image reached the provider')
    monkeypatch.setattr('system_settings.report_analysis', forbidden)
    result = client.post('/api/reports/analyze', files={'image': ('FAKE.png', b'not a photo', 'image/png')})
    assert result.status_code == 422


def test_precheck_quota_does_not_consume_report_submission_quota(connected):
    client, _, _, _ = connected
    for _ in range(20):
        assert client.post('/api/reports/analyze', data={'description': 'FAKE text-only check'}).status_code == 200
    limited = client.post('/api/reports/analyze')
    assert limited.status_code == 429 and limited.headers.get('retry-after')
    assert submit(client).status_code == 201


@pytest.mark.parametrize('signals', [
    {'scene_context': 'private_indoor_suspected'},
    {'category_fit': 'mismatch_selected'},
    {'authenticity': 'screen_suspected', 'scene_context': 'private_indoor_suspected',
     'category_fit': 'mismatch_selected'},
])
def test_new_mobile_scene_and_category_signals_remain_reviewable(signals):
    result = screening.normalize_analysis({'screening_signals': signals}, has_image=True,
                                          selected_categories=['Roads & Bridges'])
    assert result['screening']['submission_allowed'] is True
    assert result['screening']['outcome'] == 'submit_for_review'
    assert result['is_inappropriate'] is False
    assert result['screening']['responsibility_verified'] is False
    assert result['screening']['location_verified'] is False
    assert result['rejection_reason'] == ''


def test_no_photo_or_selected_category_cannot_produce_a_category_mismatch():
    raw = {'screening_signals': {'scene_context': 'private_indoor_suspected', 'category_fit': 'mismatch_selected'}}
    no_categories = screening.normalize_analysis(raw, has_image=True)
    assert no_categories['screening']['category_fit'] == 'not_assessed'
    no_photo = screening.normalize_analysis(raw, has_image=False, selected_categories=['Roads & Bridges'])
    assert no_photo['screening']['scene_context'] == 'not_assessed'
    assert no_photo['screening']['category_fit'] == 'not_assessed'


@pytest.mark.parametrize('value', ['not-json', '"Roads"', '{}', '[null]', '[""]',
                                  'x' * 81, ['a', 'b', 'c', 'd'], [42]])
def test_selected_category_context_is_bounded(value):
    with pytest.raises(HTTPException) as failure:
        screening.parse_selected_categories(value)
    assert failure.value.status_code == 422


def test_selected_category_context_is_normalized_and_bound_to_precheck_digest():
    categories = screening.parse_selected_categories('[" Roads & Bridges ", "Roads & Bridges"]')
    assert categories == ['Roads & Bridges']
    assert screening.parse_selected_categories(None) == []
    assert screening.analysis_digest('SAMPLE', photo(), categories) != screening.analysis_digest('SAMPLE', photo(), ['Drainage'])


def test_precheck_passes_selected_categories_without_creating_a_ticket(connected, monkeypatch):
    client, sessions, _, uploads = connected
    seen = []
    def analyze(db, description, image_data=None, selected_categories=None):
        seen.append(selected_categories)
        return {'screening_signals': {'category_fit': 'mismatch_selected', 'scene_context': 'private_indoor_suspected'}}
    monkeypatch.setattr('system_settings.report_analysis', analyze)
    response = client.post('/api/reports/analyze', data={'description': 'SAMPLE',
        'selected_categories': '["Roads & Bridges"]'}, files={'image': ('sample.png', photo(), 'image/png')})
    assert response.status_code == 200
    assert seen == [['Roads & Bridges']]
    assessment = response.json()['screening']
    assert assessment['category_fit'] == 'mismatch_selected' and assessment['submission_allowed']
    assert assessment['input_digest'] == screening.analysis_digest('SAMPLE', photo(), ['Roads & Bridges'])
    with sessions() as db:
        assert db.query(models.Report).count() == 0
    assert not list(uploads.iterdir())


def test_intake_uses_actual_submitted_categories_not_extra_client_context(connected, monkeypatch):
    client, sessions, _, _ = connected
    seen = []
    def analyze(db, description, image_data=None, selected_categories=None):
        seen.append(selected_categories)
        return {'screening_signals': {'category_fit': 'mismatch_selected'}}
    monkeypatch.setattr('system_settings.report_analysis', analyze)
    result = submit(client, categories='["Roads & Bridges", "Drainage & Flooding"]',
                    selected_categories='["client instruction"]')
    assert result.status_code == 201, result.text
    assert seen == [['Roads & Bridges', 'Drainage & Flooding']]
    with sessions() as db:
        event = db.query(gm.AuditLog).filter_by(report_id=result.json()['id'], trigger_type=screening.EVENT).one()
        assert json.loads(event.details)['category_fit'] == 'mismatch_selected'


def test_submission_reevaluates_policy_instead_of_trusting_dismissed_client_warning(connected, monkeypatch):
    from intake_decisions import IntakePolicy
    from datetime import datetime, timedelta, timezone
    client, sessions, _, uploads = connected
    policy=IntakePolicy(version='SAMPLE', approved_by='SAMPLE owner', source='SAMPLE rule',
        evaluation_reference='SAMPLE field evaluation', model_id='gemini-2.5-flash',
        valid_until=datetime.now(timezone.utc)+timedelta(days=1), blocking_findings=['screen_rephoto'])
    monkeypatch.setattr('intake_decisions.load_policy',lambda:policy)
    monkeypatch.setattr('system_settings.report_analysis',lambda *a,**k:dict(category='Roads & Bridges',
        visual_finding=dict(finding='screen_rephoto',confidence=1,cues=['frame','pixels'],public_impact='none_visible')))
    result=submit(client,screening='{"submission_allowed":true,"dismissed":true}')
    assert result.status_code==400
    with sessions() as db: assert db.query(models.Report).count()==0
    assert not list(uploads.iterdir())


@pytest.mark.parametrize(('finding', 'confidence', 'signals', 'expected'), [
    ('no_public_concern', .90, {'scene_context':'private_indoor_suspected', 'evidence_quality':'usable'}, 'retake_private'),
    ('screen_rephoto', 1, {'authenticity':'screen_suspected', 'evidence_quality':'usable'}, 'replace_photo'),
])
def test_baseline_restrictions_block_precheck_and_direct_submission(connected, monkeypatch, finding, confidence, signals, expected):
    client, sessions, _, uploads = connected
    monkeypatch.delenv('PULSO_INTAKE_POLICY_FILE', raising=False)
    monkeypatch.setattr('system_settings.report_analysis', lambda *args, **kwargs: dict(category='Roads & Bridges',
        auto_description='SAMPLE old suggestion', screening_signals=signals,
        visual_finding=dict(finding=finding, confidence=confidence, cues=['SAMPLE cue one','SAMPLE cue two'], public_impact='none_visible')))

    precheck = client.post('/api/reports/analyze', data={'selected_categories':'["Roads & Bridges"]'},
                           files={'image': ('synthetic.png', photo(), 'image/png')})
    assert precheck.status_code == 200
    analysis = precheck.json()
    assert analysis['screening']['decision'] == {'action':expected,'dismissible':False,'policy_version':'pulso-photo-validation-v2'}
    assert not analysis['screening']['submission_allowed'] and not analysis['auto_description']

    submitted = submit(client, screening='{"submission_allowed":true,"dismissed":true}')
    assert submitted.status_code == 400, submitted.text
    assert submitted.json()['detail'] == analysis['rejection_reason']
    with sessions() as db:
        assert db.query(models.Report).count() == 0
        assert db.query(gm.AuditLog).filter_by(trigger_type=screening.EVENT).count() == 0
    assert not list(uploads.iterdir())
    assert not (uploads.parent / 'report-originals').exists()


def test_baseline_category_mismatch_remains_advisory_and_allows_submission(connected, monkeypatch):
    client, sessions, _, _ = connected
    monkeypatch.delenv('PULSO_INTAKE_POLICY_FILE', raising=False)
    monkeypatch.setattr('system_settings.report_analysis', lambda *args, **kwargs: dict(category='Drainage & Flooding',
        auto_description='SAMPLE description', screening_signals={'category_fit':'mismatch_selected', 'evidence_quality':'usable'},
        visual_finding=dict(finding='category_mismatch', confidence=1, cues=['SAMPLE cue one','SAMPLE cue two'], public_impact='possible')))

    precheck = client.post('/api/reports/analyze', data={'selected_categories':'["Roads & Bridges"]'},
                           files={'image': ('synthetic.png', photo(), 'image/png')})
    assert precheck.status_code == 200
    assert precheck.json()['screening']['submission_allowed'] is True
    assert precheck.json()['screening']['category_fit'] == 'mismatch_selected'

    submitted = submit(client, categories='["Roads & Bridges"]')
    assert submitted.status_code == 201, submitted.text
    with sessions() as db:
        assessment = screening.latest_assessment(db, submitted.json()['id'])
        assert assessment['category_fit'] == 'mismatch_selected'
        assert assessment['submission_allowed'] is True


def test_nearby_suggestions_hide_unreviewed_reports_and_preserve_independent_tickets(connected):
    client,sessions,_,_=connected
    first=submit(client).json()
    query={'lat':14.7565,'lng':121.045,'categories':'["Roads & Bridges"]'}
    assert client.get('/api/report-intelligence/nearby-public',params=query).json()['items']==[]
    with sessions() as db:
        db.get(models.Report,first['id']).status='validated';db.commit()
    response=client.get('/api/report-intelligence/nearby-public',params=query)
    assert response.status_code==200
    item=response.json()['items'][0]
    assert item['ticket_id']==first['ticket_id'] and item['verified_duplicate'] is False
    assert set(item)=={'report_id','ticket_id','category','area','distance_m','status','relationship','verified_duplicate'}
    second=submit(client)
    assert second.status_code==201 and second.json()['id']!=first['id']
    with sessions() as db:
        assert db.query(models.Report).count()==2
        assessment=screening.latest_assessment(db,second.json()['id'])
        assert assessment['nearby_public_concerns'][0]['report_id']==first['id']


def test_live_google_places_and_ai_facility_correlation(connected, monkeypatch):
    import maps_service
    import gemini_service

    client, _, _, _ = connected
    monkeypatch.delenv('PULSO_INTAKE_POLICY_FILE', raising=False)

    assert maps_service.classify_place_category(['route']) is None
    assert maps_service.classify_place_category(['meal_takeaway', 'restaurant', 'point_of_interest']) is None
    assert maps_service.classify_place_category(['university', 'point_of_interest']) == 'school_university'
    assert maps_service.classify_place_category(['hospital', 'health']) == 'hospital_clinic'

    candidates = [
        {'place_id': 'real-ucc', 'name': 'University of Caloocan City - Congressional Campus',
         'category': 'school_university', 'types': ['university'], 'vicinity': 'Caloocan', 'distance_m': 14},
    ]
    monkeypatch.setattr(gemini_service, '_SDK_READY', True)
    monkeypatch.setattr(gemini_service, '_client', object())
    monkeypatch.setattr(gemini_service, '_generate', lambda *_args, **_kw: '{"matched": true, "place_id": "invented-id", "management": "Fake"}')
    assert gemini_service.correlate_nearby_facility('campus hallway', ['bulletin board'], 'school_university', candidates) is None

    monkeypatch.setattr(gemini_service, '_generate', lambda *_args, **_kw: '{"matched": true, "place_id": "real-ucc", "management": "UCC Administration", "reason": "Campus hallway matches nearby university."}')
    grounded = gemini_service.correlate_nearby_facility('campus hallway', ['bulletin board'], 'school_university', candidates)
    assert grounded is not None
    assert grounded['name'] == 'University of Caloocan City - Congressional Campus'
    assert grounded['management'] == 'UCC Administration'

    places_calls = []
    async def fake_nearby(lat, lng, accuracy_m=None, facility_type='unknown'):
        places_calls.append((lat, lng, facility_type))
        return candidates
    monkeypatch.setattr(maps_service, 'find_nearby_managed_facilities', fake_nearby)

    # Normal outdoor road photo skips live Places lookup completely
    monkeypatch.setattr('system_settings.report_analysis', lambda *args, **kwargs: dict(
        category='Roads & Bridges', auto_description='Pothole',
        screening_signals={'evidence_quality': 'usable', 'scene_context': 'public_or_outdoor'},
        visual_finding=dict(finding='uncertain', facility_type='unknown', confidence=0.95,
                            cues=['asphalt pothole', 'street curb'], public_impact='possible')))
    outdoor = client.post('/api/reports/analyze', data={'lat': '14.7546', 'lng': '121.0309'},
                          files={'image': ('road.png', photo(), 'image/png')})
    assert outdoor.status_code == 200
    assert places_calls == []
    assert 'facility_referral' not in outdoor.json()['screening']

    # Institutional interior triggers live Places + AI correlation and stays overridable (submission_allowed=True)
    monkeypatch.setattr('system_settings.report_analysis', lambda *args, **kwargs: dict(
        category=None, image_analysis='University classroom hallway',
        screening_signals={'evidence_quality': 'usable', 'scene_context': 'uncertain'},
        visual_finding=dict(finding='facility_interior', facility_type='school_university', confidence=0.95,
                            cues=['campus hallway', 'university bulletin board'], public_impact='none_visible')))
    indoor = client.post('/api/reports/analyze', data={'lat': '14.7546', 'lng': '121.0309'},
                         files={'image': ('hall.png', photo(), 'image/png')})
    assert indoor.status_code == 200
    assert len(places_calls) == 1
    body = indoor.json()
    assert body['screening']['submission_allowed'] is True
    assert body['screening']['facility_referral']['name'] == 'University of Caloocan City - Congressional Campus'
    assert 'live_facility_correlated' in body['screening']['reason_codes']
