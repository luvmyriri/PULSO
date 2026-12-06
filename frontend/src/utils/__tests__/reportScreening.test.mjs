import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { isReportPhotoRestricted, canAutoAdvancePhoto, screeningMessageKey, selectedCategoriesForAnalysis, getLiveFacilityReferral, REPORT_SCREENING_VERSION } from '../reportScreening.js';

test('unknown category, legacy invalid-photo flags and suspected screens remain reviewable', () => {
    for (const result of [null, {}, { is_inappropriate: true }, { is_infrastructure: false },
        { category: 'Undetermined' }, { screening: { outcome: 'restricted_upload', submission_allowed: false } },
        { screening: { version: REPORT_SCREENING_VERSION, outcome: 'submit_for_review', authenticity: 'screen_suspected' } }]) {
        assert.equal(isReportPhotoRestricted(result), false);
    }
});

test('only the explicit current upload restriction blocks the photo step', () => {
    const result = { screening: { version: REPORT_SCREENING_VERSION, outcome: 'restricted_upload', submission_allowed: false } };
    assert.equal(isReportPhotoRestricted(result), true);
    assert.equal(screeningMessageKey(result), 'reportScreening.replacePhoto');
    for (const action of ['replace_photo', 'retake_private', 'retake_dark', 'retake_unclear', 'correct_category', 'add_context', 'refer_management']) {
        assert.equal(screeningMessageKey({ screening: { ...result.screening, decision: { action } } }), `intakeGuidance.${action}`);
    }
    assert.equal(screeningMessageKey({ analysis_status:'unavailable', screening: { ...result.screening,
        decision:{action:'retake_dark'} } }), 'intakeGuidance.retake_dark');
    assert.equal(isReportPhotoRestricted({ screening: { ...result.screening, submission_allowed: true } }), false);
});

test('a multi-category report supplies individual advisory labels while keeping reviewable scene findings', () => {
    assert.deepEqual(selectedCategoriesForAnalysis('Roads & Bridges + Drainage & Flooding'), ['Roads & Bridges', 'Drainage & Flooding']);
    assert.deepEqual(selectedCategoriesForAnalysis(['Roads', 'Roads', 'Drainage']), ['Roads', 'Drainage']);
    for (const [finding, message] of [[{scene_context:'private_indoor_suspected'}, 'privateScene'], [{category_fit:'mismatch_selected'}, 'categoryMismatch']]) {
        const analysis = { screening: {version:REPORT_SCREENING_VERSION, provider_state:'suggested', ...finding} };
        assert.equal(isReportPhotoRestricted(analysis), false);
        assert.equal(screeningMessageKey(analysis), `reportScreening.${message}`);
    }
});

test('review warnings stay visible until the resident explicitly continues', () => {
    const screening = { version: REPORT_SCREENING_VERSION, provider_state: 'suggested', authenticity: 'not_assessed',
        evidence_quality: 'usable', service_eligibility: 'unknown', content_safety: 'clear' };
    assert.equal(canAutoAdvancePhoto({ category: 'Roads', screening }), true);
    for (const benign of [{ authenticity: 'uncertain' }, { scene_context: 'uncertain' }, { category_fit: 'uncertain' }]) {
        assert.equal(canAutoAdvancePhoto({ category: 'Roads', screening: { ...screening, ...benign } }), true);
    }
    for (const change of [{ authenticity: 'screen_suspected' }, { evidence_quality: 'unclear' },
        { service_eligibility: 'potentially_out_of_service' }, { provider_state: 'unavailable' },
        { scene_context: 'private_indoor_suspected' }, { category_fit: 'mismatch_selected' }]) {
        assert.equal(canAutoAdvancePhoto({ category: 'Roads', screening: { ...screening, ...change } }), false);
        assert.equal(isReportPhotoRestricted({ category: 'Roads', screening: { ...screening, ...change } }), false);
    }
});

test('review guidance has English and Filipino parity without echoing model reasons', async () => {
    const keys = ['review', 'possibleScreen', 'scopeUnknown', 'unavailable', 'replacePhoto', 'checking', 'captured', 'privateScene', 'categoryMismatch'];
    for (const language of ['en', 'tl']) {
        const dictionary = JSON.parse(await readFile(new URL(`../../locales/${language}.json`, import.meta.url), 'utf8'));
        for (const key of keys) assert.ok(dictionary.translation.reportScreening[key]);
        for (const action of ['retake_private', 'retake_dark', 'retake_unclear', 'correct_category']) assert.ok(dictionary.translation.intakeGuidance[action]);
    }
    const screening = { version: REPORT_SCREENING_VERSION, provider_state: 'suggested', authenticity: 'screen_suspected' };
    assert.equal(screeningMessageKey({ screening }), 'reportScreening.possibleScreen');
    assert.equal(screeningMessageKey({ screening: { ...screening, provider_state: 'disabled' } }), 'reportScreening.unavailable');
});

test('live facility referral exposes facilityReferralShort without restricting submission', () => {
    const analysis = {
        category: null,
        screening: {
            version: REPORT_SCREENING_VERSION,
            provider_state: 'suggested',
            outcome: 'submit_for_review',
            submission_allowed: true,
            visual_finding: { finding: 'facility_interior', facility_type: 'school_university', confidence: 0.95, cues: ['campus hall', 'bulletin'], public_impact: 'none_visible' },
            facility_referral: { place_id: 'ucc-1', name: 'University of Caloocan City', management: 'UCC Administration', distance_m: 15 },
        },
    };
    assert.equal(isReportPhotoRestricted(analysis), false);
    assert.equal(canAutoAdvancePhoto(analysis), false);
    assert.equal(getLiveFacilityReferral(analysis)?.name, 'University of Caloocan City');
    assert.equal(screeningMessageKey(analysis), 'intakeGuidance.facilityReferralShort');
});
