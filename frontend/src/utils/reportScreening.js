// Advice about a photo is separate from the backend's explicit upload restriction.
export const REPORT_SCREENING_VERSION = 'pulso-relogic-screening-v1';

export function selectedCategoriesForAnalysis(value) {
    const labels = Array.isArray(value) ? value : typeof value === 'string' ? value.split(/[,+]/) : [];
    return [...new Set(labels.filter(label => typeof label === 'string').map(label => label.trim()).filter(Boolean))].slice(0, 3);
}

export function isReportPhotoRestricted(analysis) {
    return analysis?.screening?.version === REPORT_SCREENING_VERSION &&
        analysis.screening.outcome === 'restricted_upload' && analysis.screening.submission_allowed === false;
}

export function getLiveFacilityReferral(analysis) {
    const screening = analysis?.screening;
    if (!screening || screening.version !== REPORT_SCREENING_VERSION || isReportPhotoRestricted(analysis)) {
        return null;
    }
    const referral = screening.facility_referral;
    return referral && typeof referral === 'object' && referral.name ? referral : null;
}

export function canAutoAdvancePhoto(analysis) {
    const finding = analysis?.screening;
    return Boolean(
        finding?.version === REPORT_SCREENING_VERSION &&
        !isReportPhotoRestricted(analysis) &&
        !getLiveFacilityReferral(analysis) &&
        analysis.category &&
        finding.provider_state === 'suggested' &&
        finding.evidence_quality !== 'unclear' &&
        finding.content_safety === 'clear' &&
        screeningMessageKey(analysis) === null
    );
}

export function screeningMessageKey(analysis) {
    const screening = analysis?.screening;
    if (isReportPhotoRestricted(analysis)) {
        const action = screening.decision?.action;
        if (['replace_photo', 'retake_private', 'retake_dark', 'retake_unclear', 'add_context', 'correct_category', 'refer_management'].includes(action)) {
            return `intakeGuidance.${action}`;
        }
        return 'reportScreening.replacePhoto';
    }
    if (analysis?.analysisStatus === 'failed' || ['disabled', 'unavailable'].includes(analysis?.analysis_status)) {
        return 'reportScreening.unavailable';
    }
    if (!screening || screening.version !== REPORT_SCREENING_VERSION) return null;
    if (screening.provider_state !== 'suggested') return 'reportScreening.unavailable';
    if (getLiveFacilityReferral(analysis)) return 'intakeGuidance.facilityReferralShort';
    if (screening.visual_finding?.finding === 'no_public_concern') return 'intakeGuidance.noPublicConcern';
    if (screening.visual_finding?.finding === 'facility_interior') return 'intakeGuidance.facilityUncertain';
    if (screening.visual_finding?.finding === 'screen_rephoto') return 'reportScreening.possibleScreen';
    if (screening.visual_finding?.finding === 'category_mismatch') return 'reportScreening.categoryMismatch';
    if (screening.authenticity === 'screen_suspected') return 'reportScreening.possibleScreen';
    if (screening.scene_context === 'private_indoor_suspected') return 'reportScreening.privateScene';
    if (screening.category_fit === 'mismatch_selected') return 'reportScreening.categoryMismatch';
    if (screening.service_eligibility === 'potentially_out_of_service') return 'reportScreening.scopeUnknown';
    return null;
}
