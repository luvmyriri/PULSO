"""Synthetic decision-contract tests, not evidence of field classification accuracy."""
from datetime import datetime, timedelta, timezone
import json
import pytest
from intake_decisions import load_policy, match_facility_deterministically, VisualFinding
from report_screening import finalize_analysis
from report_intelligence import LocationEvidence


def analyze(finding='screen_rephoto', **kwargs):
    raw = dict(category='Roads & Bridges', screening_signals={'evidence_quality': 'usable'},
               visual_finding=dict(finding=finding, confidence=1, cues=['visible frame', 'screen pixel grid'], public_impact='none_visible'))
    raw.update(kwargs.pop('raw', {}))
    return finalize_analysis(raw, has_image=kwargs.pop('has_image', True), input_digest='synthetic', **kwargs)


@pytest.fixture
def policy(tmp_path, monkeypatch):
    value = dict(version='SAMPLE-v1', approved_by='SAMPLE policy owner', source='SAMPLE policy',
        evaluation_reference='SAMPLE field evaluation', model_id='gemini-2.5-flash',
        valid_until=(datetime.now(timezone.utc)+timedelta(days=1)).isoformat(),
        blocking_findings=['screen_rephoto','no_public_concern','category_mismatch'],
        facilities=[dict(rule_id='sample', name='SAMPLE campus', management='SAMPLE administration', source='SAMPLE boundary', categories=['Roads & Bridges'],
            geometry={'type':'Polygon','coordinates':[[[121,14],[121.01,14],[121.01,14.01],[121,14.01],[121,14]]]})])
    file=tmp_path/'policy.json'
    def save(): file.write_text(json.dumps(value))
    save()
    monkeypatch.setenv('PULSO_INTAKE_POLICY_FILE',str(file))
    monkeypatch.setenv('GEMINI_MODEL','gemini-2.5-flash')
    return value,save


def test_missing_or_invalid_policy_never_turns_model_guess_into_rejection(monkeypatch):
    monkeypatch.delenv('PULSO_INTAKE_POLICY_FILE',raising=False)
    assert analyze()['screening']['submission_allowed'] is True
    monkeypatch.setenv('PULSO_INTAKE_POLICY_FILE','not-a-real-policy')
    assert load_policy() is None


def test_baseline_photo_rules_run_without_a_facility_policy(monkeypatch):
    monkeypatch.delenv('PULSO_INTAKE_POLICY_FILE', raising=False)
    interior = dict(visual_finding=dict(finding='no_public_concern', confidence=.9,
        cues=['household furniture', 'residential cabinets'], public_impact='none_visible'),
        screening_signals={'scene_context':'private_indoor_suspected','evidence_quality':'usable'})
    private = analyze(raw=interior)['screening']
    assert private['decision'] == {'action':'retake_private','dismissible':False,'policy_version':'pulso-photo-validation-v2'}
    assert not private['submission_allowed']
    screen = analyze(raw={'screening_signals':{'authenticity':'screen_suspected'}})['screening']
    assert screen['decision']['action'] == 'replace_photo' and not screen['submission_allowed']
    mismatch = analyze('category_mismatch', selected_categories=['Roads'],
                       raw={'screening_signals':{'category_fit':'mismatch_selected'}})['screening']
    assert mismatch['submission_allowed'] is True
    assert mismatch['category_fit'] == 'mismatch_selected'
    assert 'category_mismatch' in mismatch['reason_codes']
    assert analyze(raw={**interior, 'screening_signals': {
        'scene_context': 'private_indoor_suspected', 'evidence_quality': 'unclear',
    }})['screening']['submission_allowed']
    assert analyze(raw={**interior, 'screening_signals': {
        'scene_context': 'public_or_outdoor', 'evidence_quality': 'usable',
    }})['screening']['submission_allowed']
    assert analyze(raw={**interior, 'visual_finding': {
        **interior['visual_finding'], 'confidence': .89,
    }})['screening']['submission_allowed']
    interior['visual_finding']['public_impact'] = 'possible'
    assert analyze(raw=interior)['screening']['submission_allowed']
    assert analyze('facility_interior')['screening']['submission_allowed']


def test_evaluated_policy_blocks_clear_screen_but_not_provider_failure_or_missing_photo(policy):
    result=analyze()['screening']
    assert result['submission_allowed'] is False and result['decision']['dismissible'] is False
    assert result['decision']['action']=='replace_photo'
    for kwargs in [dict(has_image=False),dict(raw={'analysis_status':'unavailable'}),
                   dict(raw={'visual_finding':{'finding':'screen_rephoto','confidence':1,'cues':['one cue'],'public_impact':'none_visible'}})]:
        assert analyze(**kwargs)['screening']['submission_allowed'] is True


def test_policy_expiry_and_model_change_disable_blocking(policy,monkeypatch):
    value,save=policy
    monkeypatch.setenv('GEMINI_MODEL','different-model')
    assert analyze()['screening']['submission_allowed'] is True
    monkeypatch.setenv('GEMINI_MODEL','gemini-2.5-flash')
    value['valid_until']='2020-01-01T00:00:00Z';save()
    assert analyze()['screening']['submission_allowed'] is True


def test_private_interior_requires_a_clear_no_public_concern_finding(policy):
    finding = dict(finding='no_public_concern', confidence=1, cues=['kitchen cabinets', 'interior appliances'],
                   public_impact='none_visible')
    signals = dict(scene_context='private_indoor_suspected', evidence_quality='usable')
    result = analyze(raw={'visual_finding': finding, 'screening_signals': signals})['screening']
    assert result['decision']['action'] == 'retake_private'
    assert not result['submission_allowed'] and not result['decision']['dismissible']
    for change in [dict(public_impact='possible'), dict(confidence=.98), dict(cues=['Cabinet', ' cabinet ']),
                   dict(finding='uncertain')]:
        assert analyze(raw={'visual_finding': {**finding, **change}, 'screening_signals': signals})['screening']['submission_allowed']
    assert analyze(raw={'visual_finding': finding, 'screening_signals': {**signals, 'evidence_quality': 'unclear'}})['screening']['submission_allowed']


def test_definite_category_mismatch_requests_correction_only_for_selected_categories(policy):
    raw = dict(visual_finding=dict(finding='category_mismatch', confidence=1, cues=['broken concrete curb', 'damaged sidewalk'],
        public_impact='possible'), screening_signals={'category_fit':'mismatch_selected', 'evidence_quality':'usable'})
    assessment = analyze(raw=raw, selected_categories=['Water Pipeline'])['screening']
    assert assessment['decision']['action'] == 'correct_category' and not assessment['submission_allowed']
    assert analyze(raw=raw)['screening']['submission_allowed']
    raw['screening_signals']['category_fit'] = 'matches_selected'
    assert analyze(raw=raw, selected_categories=['Roads & Bridges'])['screening']['submission_allowed']


def test_facility_requires_fresh_accuracy_circle_category_and_visible_interior(policy):
    evidence=LocationEvidence.model_validate(dict(source='device',device_fix=dict(latitude=14.005,longitude=121.005,accuracy_m=8,measured_at=datetime.now(timezone.utc))))
    kwargs=dict(latitude=14.005,longitude=121.005,location_evidence=evidence,selected_categories=['Roads & Bridges'])
    result=analyze('facility_interior',**kwargs)['screening']
    assert result['submission_allowed'] is False and result['decision']['facility']['name']=='SAMPLE campus'
    for changes in [dict(selected_categories=['Electrical']), dict(latitude=14), dict(location_evidence=LocationEvidence())]:
        assert analyze('facility_interior',**{**kwargs,**changes})['screening']['submission_allowed'] is True
    assert analyze('uncertain',**kwargs)['screening']['submission_allowed'] is True
    assert analyze('facility_interior', raw={'screening_signals': {'scene_context': 'private_indoor_suspected'}},
                   **kwargs)['screening']['submission_allowed']
    assert analyze('no_public_concern',raw={'visual_finding':dict(finding='no_public_concern',confidence=1,cues=['wall','interior'],public_impact='possible')})['screening']['submission_allowed'] is True


def test_too_dark_or_unclear_blocks_even_when_evidence_quality_is_unclear(monkeypatch):
    monkeypatch.delenv('PULSO_INTAKE_POLICY_FILE', raising=False)
    blocked = analyze('too_dark_or_unclear', raw=dict(category=None,
        screening_signals=dict(evidence_quality='unclear', scene_context='uncertain'),
        visual_finding=dict(finding='too_dark_or_unclear', confidence=0.9,
                            cues=['very dark frame', 'obscured details'], public_impact='none_visible')))
    assert blocked['screening']['submission_allowed'] is False
    assert blocked['screening']['decision']['action'] == 'retake_unclear'
    assert analyze('too_dark_or_unclear', raw=dict(category=None,
        screening_signals=dict(evidence_quality='unclear'),
        visual_finding=dict(finding='too_dark_or_unclear', confidence=0.9,
                            cues=['dim outdoor road', 'obscured pavement'], public_impact='possible')))['screening']['submission_allowed'] is True
    assert analyze('too_dark_or_unclear', raw=dict(category='Roads & Bridges',
        screening_signals=dict(evidence_quality='unclear'),
        visual_finding=dict(finding='too_dark_or_unclear', confidence=0.9,
                            cues=['dim road', 'pothole outline'], public_impact='none_visible')))['screening']['submission_allowed'] is True


def test_facility_type_and_deterministic_fallback_matching():
    finding = VisualFinding.model_validate({
        'finding': 'facility_interior',
        'facility_type': 'school_university',
        'confidence': 0.94,
        'cues': ['classroom chairs', 'whiteboard wall'],
        'public_impact': 'none_visible',
    })
    assert finding.facility_type == 'school_university'

    candidates = [
        {
            'place_id': 'place-food',
            'name': 'Campus Snack Kiosk',
            'types': ['point_of_interest', 'establishment'],
            'category': 'other_managed_facility',
            'vicinity': 'Congressional Rd',
            'distance_m': 12,
        },
        {
            'place_id': 'place-ucc',
            'name': 'University of Caloocan City - Congressional Campus',
            'types': ['university', 'point_of_interest', 'establishment'],
            'category': 'school_university',
            'vicinity': 'Congressional Rd Ext, Caloocan',
            'distance_m': 28,
        },
    ]
    matched = match_facility_deterministically(candidates, facility_type='school_university', accuracy_m=30)
    assert matched is not None
    assert matched['place_id'] == 'place-ucc'
    assert matched['name'] == 'University of Caloocan City - Congressional Campus'
    assert matched['management'] == 'University of Caloocan City - Congressional Campus Administration'
    assert matched['source'] == 'google_places_live'

    # Different visual facility category should not match an unrelated institution
    assert match_facility_deterministically(candidates, facility_type='hospital_clinic', accuracy_m=20) is None
