"""Server-owned RELogic consequences. No place-name list or provider-owned verdicts."""
from datetime import datetime, timezone
import json
import logging
import os
from pathlib import Path
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, ValidationError, model_validator
from shapely.geometry import Point, shape
from shapely.ops import transform
from shapely.errors import ShapelyError

BlockingFinding = Literal['screen_rephoto', 'no_public_concern', 'category_mismatch', 'too_dark_or_unclear']
FacilityCategory = Literal[
    'unknown',
    'school_university',
    'hospital_clinic',
    'government_building',
    'mall_commercial',
    'religious_or_civic',
    'private_compound',
]


class BaselinePhotoRules(BaseModel):
    model_config = ConfigDict(extra='forbid')
    version: str
    minimum_confidence: float = Field(ge=.90, le=1)
    private_interior_minimum_confidence: float = Field(ge=.9, le=1)
    blocking_findings: list[BlockingFinding]
    dark_luma_ceiling: int = Field(ge=0, lt=255)
    dark_minimum_fraction: float = Field(gt=0, le=1)
    bright_luma_floor: int = Field(ge=0, le=255)
    bright_maximum_fraction: float = Field(ge=0, lt=1)


BASELINE_PHOTO_RULES = BaselinePhotoRules.model_validate_json(
    (Path(__file__).with_name('schema') / 'report-photo-rules.json').read_text(encoding='utf-8'),
)


class VisualFinding(BaseModel):
    model_config = ConfigDict(extra='forbid', allow_inf_nan=False)
    finding: Literal['uncertain', 'screen_rephoto', 'no_public_concern', 'category_mismatch', 'facility_interior', 'too_dark_or_unclear'] = 'uncertain'
    facility_type: FacilityCategory = 'unknown'
    confidence: float = Field(default=0, ge=0, le=1)
    cues: list[str] = Field(default_factory=list, max_length=6)
    public_impact: Literal['possible', 'none_visible', 'unknown'] = 'unknown'


def default_management_label(place_name: str, category: str = 'unknown') -> str:
    clean = ' '.join((place_name or '').split()).strip()
    if not clean:
        return 'Facility Administration'
    if 'administration' in clean.lower():
        return clean
    if category == 'mall_commercial' and 'mall administration' not in clean.lower():
        return f'{clean} Mall Administration'
    return f'{clean} Administration'


def match_facility_deterministically(candidates, *, facility_type='unknown', accuracy_m=None):
    """Ground-truth fallback when live Google Places returns candidates without an AI tie-break."""
    if not candidates:
        return None
    max_distance = max(int(round(accuracy_m or 50)), 65)
    within = [c for c in candidates if isinstance(c, dict) and (c.get('distance_m') is None or c.get('distance_m') <= max_distance)]
    pool = within or list(candidates)
    if facility_type and facility_type != 'unknown':
        typed = [c for c in pool if c.get('category') == facility_type]
        if typed:
            best = min(typed, key=lambda c: c.get('distance_m') if c.get('distance_m') is not None else 9999)
            return {
                'place_id': best['place_id'],
                'name': best['name'],
                'management': default_management_label(best['name'], best.get('category', 'unknown')),
                'category': best.get('category', 'unknown'),
                'distance_m': best.get('distance_m'),
                'types': best.get('types', []),
                'source': 'google_places_live',
                'correlation': 'category_matched',
                'reason': None,
            }
        return None
    distinct_typed = [c for c in pool if c.get('category') not in {None, 'unknown', 'other_managed_facility'}]
    if len(distinct_typed) == 1:
        best = distinct_typed[0]
        return {
            'place_id': best['place_id'],
            'name': best['name'],
            'management': default_management_label(best['name'], best.get('category', 'unknown')),
            'category': best.get('category', 'unknown'),
            'distance_m': best.get('distance_m'),
            'types': best.get('types', []),
            'source': 'google_places_live',
            'correlation': 'single_nearby_institution',
            'reason': None,
        }
    return None


class FacilityRule(BaseModel):
    model_config = ConfigDict(extra='forbid')
    rule_id: str = Field(min_length=1, max_length=80)
    name: str = Field(min_length=1, max_length=160)
    management: str = Field(min_length=1, max_length=160)
    source: str = Field(min_length=1, max_length=500)
    categories: list[str] = Field(min_length=1, max_length=30)
    geometry: dict

    @model_validator(mode='after')
    def valid_boundary(self):
        try:
            geometry = shape(self.geometry)
        except (ValueError, TypeError, KeyError, AttributeError, ShapelyError) as exc:
            raise ValueError('Invalid facility geometry.') from exc
        if geometry.geom_type not in {'Polygon', 'MultiPolygon'} or not geometry.is_valid or geometry.is_empty:
            raise ValueError('A valid facility boundary is required.')
        x1, y1, x2, y2 = geometry.bounds
        if not (-180 <= x1 <= x2 <= 180 and -90 <= y1 <= y2 <= 90):
            raise ValueError('Use WGS84 longitude/latitude boundaries.')
        return self


class IntakePolicy(BaseModel):
    model_config = ConfigDict(extra='forbid')
    version: str = Field(min_length=1, max_length=80)
    approved_by: str = Field(min_length=1, max_length=160)
    source: str = Field(min_length=1, max_length=500)
    valid_until: datetime
    # This must identify a reviewed field evaluation, not model self-confidence.
    evaluation_reference: str = Field(min_length=1, max_length=500)
    model_id: str = Field(min_length=1, max_length=160)
    minimum_confidence: float = Field(default=.99, ge=.99, le=1)
    blocking_findings: list[BlockingFinding] = Field(default_factory=list)
    facilities: list[FacilityRule] = Field(default_factory=list, max_length=500)


def load_policy():
    path = os.getenv('PULSO_INTAKE_POLICY_FILE')
    if not path:
        return None
    try:
        file = Path(path)
        if not file.is_absolute() and not file.exists():
            file = Path(__file__).resolve().parent / file
        if file.stat().st_size > 2_000_000:
            raise ValueError('Policy exceeds size limit.')
        policy = IntakePolicy.model_validate_json(file.read_text(encoding='utf-8'))
        if policy.valid_until.tzinfo is None or policy.valid_until <= datetime.now(timezone.utc):
            raise ValueError('Policy is expired or missing a timezone.')
        if policy.model_id != os.getenv('GEMINI_MODEL', 'gemini-2.5-flash'):
            raise ValueError('Policy evaluation does not match the configured model.')
        return policy
    except (OSError, ValueError, ValidationError, TypeError):
        logging.getLogger(__name__).warning('Supplemental intake policy unavailable; retaining baseline photo validation.')
        return None


def assess(analysis, raw, *, evidence=None, latitude=None, longitude=None, categories=()):
    screening = analysis['screening']
    screening['decision'] = {'action': 'review', 'dismissible': True, 'policy_version': None}
    if screening['outcome'] == 'restricted_upload':
        screening['decision'].update(action='replace_photo', dismissible=False)
        return analysis
    try:
        visual = VisualFinding.model_validate((raw or {}).get('visual_finding', {}))
        if any(not isinstance(cue, str) or not 1 <= len(cue.strip()) <= 240 for cue in visual.cues):
            raise ValueError('Invalid visual cues.')
    except (ValidationError, ValueError, TypeError, AttributeError):
        visual = VisualFinding()
    screening['visual_finding'] = visual.model_dump()
    if not screening.get('provider_state') == 'suggested' or 'no_photo_assessed' in screening['reason_codes']:
        return analysis
    if visual.finding != 'uncertain':
        screening['reason_codes'].append(visual.finding)
    policy = load_policy()
    explicit_rule = policy is not None and visual.finding in policy.blocking_findings
    rules = policy if explicit_rule else BASELINE_PHOTO_RULES
    screening['decision']['policy_version'] = rules.version
    private_home = screening['scene_context'] == 'private_indoor_suspected'
    minimum_confidence = rules.minimum_confidence
    if (
        not explicit_rule
        and visual.finding == 'no_public_concern'
        and private_home
        and screening['evidence_quality'] == 'usable'
        and visual.public_impact == 'none_visible'
    ):
        minimum_confidence = BASELINE_PHOTO_RULES.private_interior_minimum_confidence
    # Confidence alone never suffices. Compare observations, not repeated versions of a cue.
    cues = {' '.join(cue.casefold().split()) for cue in visual.cues}
    action = None
    if (
        visual.finding == 'too_dark_or_unclear'
        and visual.finding in rules.blocking_findings
        and visual.public_impact != 'possible'
        and analysis.get('category') is None
        and len(cues) >= 2
        and visual.confidence >= 0.85
    ):
        action = 'retake_unclear'
    strong = (visual.confidence >= minimum_confidence and len(cues) >= 2
              and screening['evidence_quality'] != 'unclear')
    if not action and not strong:
        return analysis
    if not action and visual.finding in rules.blocking_findings:
        if visual.finding == 'category_mismatch':
            if explicit_rule and categories and screening['category_fit'] == 'mismatch_selected':
                action = 'correct_category'
        elif visual.public_impact == 'none_visible':
            if visual.finding == 'screen_rephoto' and (explicit_rule or screening['authenticity'] == 'screen_suspected'):
                action = 'replace_photo'
            if visual.finding == 'no_public_concern' and (explicit_rule or private_home or screening['evidence_quality'] == 'usable'):
                action = 'retake_private' if private_home else 'add_context'
    if (not action and policy and visual.finding == 'facility_interior' and not private_home and visual.public_impact == 'none_visible'
            and evidence and latitude is not None and longitude is not None):
        from report_intelligence import issue_accuracy, location_quality
        import math
        accuracy = issue_accuracy(evidence, latitude, longitude)
        # GPS is an estimate. A named POI/manual pin alone never establishes an exclusion.
        if accuracy and accuracy <= 50 and location_quality(evidence) == 'device_estimate':
            project = lambda x, y, z=None: ((x-longitude)*111320*math.cos(math.radians(latitude)), (y-latitude)*110574)
            effective_categories = set(categories) if categories else ({analysis['category']} if analysis.get('category') else None)
            matching = [
                rule for rule in policy.facilities
                if (effective_categories is None or effective_categories <= set(rule.categories))
                and transform(project, shape(rule.geometry)).contains(Point(0, 0).buffer(max(accuracy, 5)))
            ]
            if len(matching) == 1:
                rule = matching[0]
                action = 'refer_management'
                screening['decision']['policy_version'] = policy.version
                screening['decision']['facility'] = dict(rule_id=rule.rule_id, name=rule.name,
                    management=rule.management, source=rule.source)
    if action:
        screening.update(outcome='restricted_upload', submission_allowed=False)
        screening['decision'].update(action=action, dismissible=False)
        analysis['is_inappropriate'] = True  # Legacy client compatibility: means intake restriction here.
        analysis['auto_description'] = ''
        analysis['rejection_reason'] = {
            'replace_photo': 'This photo appears to show another screen. Take a photo of the actual issue.',
            'retake_private': 'This photo shows a private interior with no visible public infrastructure concern. Retake it showing the public issue or its effect on a public area.',
            'retake_unclear': 'This photo is too dark or unclear to see an infrastructure issue. Retake it with better lighting showing the problem clearly.',
            'add_context': 'The photo does not show a public infrastructure concern. Add evidence of how it affects a public area.',
            'correct_category': 'The photo clearly does not match the selected categories. Change the categories or retake the photo showing the reported issue.',
            'refer_management': ('The recorded location is inside ' + screening['decision'].get('facility', {}).get('name', 'this facility') + '. Please direct this concern to ' + screening['decision'].get('facility', {}).get('management', 'its administration') + '.'),
        }[action]
    return analysis
