import { useState } from 'react';
import { LayoutDashboard, Building2, Clock3, Shield } from 'lucide-react';
import { exportOverviewCSV, exportOverviewXLSX } from '../utils/overviewCsv';
import { GovWorkspace, GovState } from '../components/government/GovWorkspace';
import GovBiDashboard, { OverviewLoading, overviewSearchPanels } from '../components/GovBiDashboard';
import { GovAssistantSlot } from '../components/government/GovAssistantHost';
import { useGovernmentData } from '../utils/governmentApi';
import { getAuthUser } from '../utils/authSession';

export default function GovOverviewPage({ accessPending = false }) {
    const user = getAuthUser();
    const savedFirstName = (user?.first_name || user?.firstName || '').trim();
    const savedName = (user?.full_name || user?.name || '').trim();
    const greetingName = savedFirstName || savedName.replace(/^(?:engr|atty|dr|mr|mrs|ms)\.?\s+/i, '').split(/\s+/)[0];
    const { data, loading, error, reload, fetchedAt } = useGovernmentData(accessPending ? null : '/api/gov/overview');
    const navigation = useGovernmentData(accessPending ? null : '/api/gov/navigation');
    const initialLoading = accessPending || (loading && !data);
    const modules = navigation.error ? [] : navigation.data?.modules ?? [];
    const asOf = data?.as_of ? new Date(data.as_of) : fetchedAt;
    const asOfLabel = asOf && !Number.isNaN(asOf.getTime())
        ? asOf.toLocaleString('en-PH', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Manila' })
        : null;
    const sourceErrors = Object.values(data?.source_errors || {});
    const complete = data?.relationships && data?.totals && data?.report_intake && data?.priorities && data?.priority_work && Array.isArray(data?.areas) && Array.isArray(data?.work_stages);
    const exportReady = Boolean(complete && !error && sourceErrors.length === 0 && data?.as_of);
    const [isExporting, setIsExporting] = useState(false);
    const [exportError, setExportError] = useState('');

    async function handleExport(kind, format = 'xlsx', options) {
        if (!exportReady || isExporting) return;
        setIsExporting(true);
        setExportError('');
        try {
            if (format === 'csv') exportOverviewCSV(data, kind, options);
            else await exportOverviewXLSX(data, kind, options);
        } catch (err) {
            console.error(`Failed to export overview ${format}:`, err);
            setExportError(`The ${format === 'csv' ? 'CSV' : 'Excel'} download could not be prepared. Try again.`);
        } finally {
            setIsExporting(false);
        }
    }

    return <GovWorkspace
        className="gov-overview-workspace"
        title="Dashboard"
        headingIcon={<span className="gov-overview-title-icon" aria-hidden="true"><LayoutDashboard size={17}/></span>}
        accessPending={accessPending}
        searchPanels={complete && !error ? overviewSearchPanels(modules.includes('reports')) : []}
        onRefresh={reload}
        refreshing={loading}
        refreshLabel={loading && data ? 'Refreshing overview' : 'Refresh overview'}
    >
        <section className="gov-overview-welcome" aria-label="Overview context">
            <div className="gov-overview-welcome__copy">
                <span className="gov-overview-welcome__mark" aria-hidden="true">{initialLoading
                    ? <img className="gov-overview-loading-mark" src="/pulso-logo.png" alt="" width="27" height="27"/>
                    : <Building2 size={24}/>}</span>
                <div>
                    {(() => {
                        const welcomeText = initialLoading ? 'Loading overview…' : greetingName && !greetingName.includes('@') ? `Hello, ${greetingName}.` : 'Hello.';
                        return <h2 key={welcomeText} data-text={welcomeText}>{welcomeText}</h2>;
                    })()}
                    <p>Here’s what’s in motion across city engineering.</p>
                </div>
            </div>
            <div className="gov-overview-welcome__context" aria-hidden={initialLoading || undefined}>
                <span><Shield size={13} aria-hidden="true"/>{initialLoading ? <i className="gov-placeholder"/> : !error && data?.scope || 'Scope unavailable'}</span>
                <span><Clock3 size={13} aria-hidden="true"/>{initialLoading ? <i className="gov-placeholder"/> : !error && asOfLabel ? `As of ${asOfLabel}` : 'Source time unavailable'}</span>
            </div>
        </section>
        <p className="sr-only" role="status">{initialLoading ? 'Loading operations overview' : loading ? 'Refreshing overview' : ''}</p>
        {initialLoading && <OverviewLoading canViewDemand={modules.includes('reports')}/>}
        <GovState error={error} onRetry={reload}/>
        {exportError && <p className="gov-bi-source-error" role="alert">{exportError}</p>}
        {!accessPending && <GovAssistantSlot />}
        {!error && data && <>
            {sourceErrors.length > 0 && <div className="gov-bi-source-error" role="alert"><strong>Some supporting records could not be loaded.</strong><span>{sourceErrors.join(' ')}</span><button type="button" onClick={reload}>Retry overview</button></div>}
            {complete
                ? <GovBiDashboard data={data} modules={modules} onExport={exportReady && !loading && !isExporting ? handleExport : null}/>
                : <div className="gov-bi-source-error" role="alert"><strong>Dashboard data is incomplete.</strong><span>Refresh to load the report and work-order relationships.</span><button type="button" onClick={reload}>Retry overview</button></div>}
        </>}
    </GovWorkspace>;
}
