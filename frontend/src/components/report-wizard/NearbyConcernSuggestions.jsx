import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { API_BASE_URL } from '../../utils/apiBase';
import { selectedCategoriesForAnalysis } from '../../utils/reportScreening';

export default function NearbyConcernSuggestions({ location, categories }) {
  const { t } = useTranslation();
  const [result, setResult] = useState(null);
  const [dismissed, setDismissed] = useState(null);
  const labels = JSON.stringify(selectedCategoriesForAnalysis(categories));
  const lat = location?.lat, lng = location?.lng;
  const key = JSON.stringify([lat, lng, labels]);
  useEffect(() => {
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || labels === '[]') return;
    const controller = new AbortController();
    const query = new URLSearchParams({ lat, lng, categories: labels });
    fetch(`${API_BASE_URL}/api/report-intelligence/nearby-public?${query}`, { signal: controller.signal })
      .then(response => { if (!response.ok) throw new Error(); return response.json(); })
      .then(data => { if (!controller.signal.aborted) setResult({ key, items: data.items, failed: false }); })
      .catch(() => { if (!controller.signal.aborted) setResult({ key, items: [], failed: true }); });
    return () => controller.abort();
  }, [lat, lng, labels, key]);
  if (!result || result.key !== key || dismissed === key) return null;
  if (result.failed) return <p role="status" className="text-sm">{t('intakeGuidance.nearbyUnavailable')}</p>;
  if (!result.items?.length) return null;
  return <section className="border-t border-slate-200 py-3 dark:border-slate-700 text-sm" aria-label={t('intakeGuidance.nearby')}>
    <details><summary className="min-h-11 cursor-pointer font-semibold focus-visible:outline-3 focus-visible:outline-blue-600">{t('intakeGuidance.nearby')}</summary>
      <p>{t('intakeGuidance.nearbyHelp')}</p>
      <ul className="divide-y divide-slate-200 dark:divide-slate-700">{result.items.map(item => <li key={item.report_id} className="py-2">
        <strong>{item.ticket_id}</strong> · {item.category} · {item.area} · {t('intakeGuidance.distance', { distance: item.distance_m })}
      </li>)}</ul>
      <button type="button" className="min-h-11 underline focus-visible:outline-3 focus-visible:outline-blue-600" onClick={() => setDismissed(key)}>{t('intakeGuidance.differentConcern')}</button>
    </details>
  </section>;
}
