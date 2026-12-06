import React, { Suspense, lazy } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import {
    loadAdministrationWorkspacePage,
    loadGovAnalyticsPage,
    loadGovDivisionPage,
    loadGovReportsDashboard,
    loadGovReportsMapPage,
    loadPredictiveMaintenancePage,
    loadRecordsWorkspacePage,
    loadWorkOrdersPage,
} from '../components/government/routePrefetch';
import GovSystemBanner from '../components/GovSystemBanner';
import { useGovernmentData } from '../utils/governmentApi';
import { GovState } from '../components/government/GovWorkspace';
import {
    GOVERNMENT_WORKSPACES,
    getAvailableWorkspaceViews,
    readGovernmentUser,
} from '../components/governmentWorkspaceConfig';

const GovReportsDashboard = lazy(loadGovReportsDashboard);
const GovReportsMapPage = lazy(loadGovReportsMapPage);
const GovAnalyticsPage = lazy(loadGovAnalyticsPage);
const AdministrationWorkspacePage = lazy(loadAdministrationWorkspacePage);
const PredictiveMaintenancePage = lazy(loadPredictiveMaintenancePage);
const RecordsWorkspacePage = lazy(loadRecordsWorkspacePage);
const WorkOrdersPage = lazy(loadWorkOrdersPage);
const GovDivisionPage = lazy(loadGovDivisionPage);

function ClosedOperationsView() {
    return <GovDivisionPage workspace="operations" activePathOverride="/gov/reports-archive" />;
}

function UpdatesOperationsView() {
    return <GovDivisionPage workspace="operations" activePathOverride="/gov/advisories" />;
}

const VIEW_COMPONENTS = {
    operations: {
        dispatch: GovReportsMapPage,
        reports: GovReportsDashboard,
        'work-orders': WorkOrdersPage,
        closed: ClosedOperationsView,
        updates: UpdatesOperationsView,
    },
    records: {
        registry: RecordsWorkspacePage,
        documents: RecordsWorkspacePage,
        timeline: RecordsWorkspacePage,
        audit: RecordsWorkspacePage,
    },
    insights: {
        overview: GovAnalyticsPage,
        analytics: GovAnalyticsPage,
        predictive: PredictiveMaintenancePage,
    },
    administration: {
        staff: AdministrationWorkspacePage,
        roles: AdministrationWorkspacePage,
        audit: AdministrationWorkspacePage,
        residents: AdministrationWorkspacePage,
        settings: AdministrationWorkspacePage,
        'automated-ai': AdministrationWorkspacePage,
        agents: AdministrationWorkspacePage,
        'ai-tools': AdministrationWorkspacePage,
    },
};

export default function GovernmentWorkspaceRoute({ workspace }) {
    const location = useLocation();
    const access = useGovernmentData('/api/gov/navigation');
    const currentUser = readGovernmentUser();
    const definition = GOVERNMENT_WORKSPACES[workspace];
    const availableViews = getAvailableWorkspaceViews(workspace, currentUser, access.data?.modules || []);
    const searchParams = new URLSearchParams(location.search);
    const rawRequested = searchParams.get('view') || searchParams.get('tab');
    const requestedView =
        rawRequested === 'agents' || rawRequested === 'ai-tools'
            ? 'automated-ai'
            : rawRequested === 'overview'
            ? 'analytics'
            : rawRequested;
    const activeView = availableViews.find((view) => view.key === requestedView) || availableViews[0];

    if (access.loading || access.error) return <GovState loading={access.loading} error={access.error} onRetry={access.reload}/>;
    if (!definition || !activeView) return <Navigate to="/gov/my-dashboard" replace />;
    if (requestedView && requestedView !== activeView.key) {
        const nextParams = new URLSearchParams(location.search);
        nextParams.set('view', activeView.key);
        nextParams.set('tab', activeView.key);
        return <Navigate to={`${definition.path}?${nextParams.toString()}`} replace />;
    }

    const ActiveComponent = VIEW_COMPONENTS[workspace]?.[activeView.key];
    if (!ActiveComponent) return <Navigate to="/gov/my-dashboard" replace />;

    const isEmergency = Boolean(currentUser?.emergency_access_active);

    return (
        <div className="gov-workspace-route-container">
            {isEmergency && (
                <GovSystemBanner
                    type="emergency_access"
                />
            )}
            <GovSystemBanner autoOffline={true} />
            <Suspense fallback={<div className="gov-page-suspense" aria-busy="true" />}>
                <ActiveComponent workspace={workspace} />
            </Suspense>
        </div>
    );
}
