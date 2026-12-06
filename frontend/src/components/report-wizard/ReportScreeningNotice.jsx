import React, { useState } from 'react';
import { Info } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { getLiveFacilityReferral, isReportPhotoRestricted, screeningMessageKey } from '../../utils/reportScreening';

export default function ReportScreeningNotice({ analysis }) {
    const { t } = useTranslation();
    const message = screeningMessageKey(analysis);
    const [dismissed, setDismissed] = useState(null);
    const fingerprint = JSON.stringify([analysis?.screening?.input_digest, analysis?.screening?.assessed_at, message]);
    if (!message) return null;
    const restricted = isReportPhotoRestricted(analysis);
    if (!restricted && dismissed === fingerprint) return null;
    const decision = analysis?.screening?.decision;
    const liveFacility = getLiveFacilityReferral(analysis);
    return <div role={restricted ? 'alert' : 'status'} aria-live="polite" aria-atomic="true"
        className="flex items-start gap-2 text-sm leading-relaxed text-slate-700 dark:text-slate-200">
        <Info size={16} aria-hidden="true" className="mt-0.5 shrink-0" />
        <span>{t(message, {
            facility: decision?.facility?.name || liveFacility?.name,
            management: decision?.facility?.management || liveFacility?.management,
            distance: liveFacility?.distance_m ?? 0,
        })}</span>
        {!restricted && <button type="button" aria-label={t('intakeGuidance.dismiss')}
            className="min-h-11 min-w-11 shrink-0 underline focus-visible:outline-3 focus-visible:outline-blue-600"
            onClick={() => setDismissed(fingerprint)}>{t('intakeGuidance.dismiss')}</button>}
    </div>;
}
