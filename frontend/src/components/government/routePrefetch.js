import { prefetchGovernmentData, prefetchReportsCached } from '../../utils/governmentApi';

export const loadGovOverviewPage = () => import('../../pages/GovOverviewPage');
export const loadGovTodayPage = () => import('../../pages/GovTodayPage');
export const loadGovReportsDashboard = () => import('../../pages/GovReportsDashboard');
export const loadWorkOrdersPage = () => import('../../pages/WorkOrdersPage');
export const loadGovAssetsPage = () => import('../../pages/GovAssetsPage');
export const loadRecordsWorkspacePage = () => import('../../pages/RecordsWorkspacePage');
export const loadGovAnalyticsPage = () => import('../../pages/GovAnalyticsPage');
export const loadPredictiveMaintenancePage = () => import('../../pages/PredictiveMaintenancePage');
export const loadGovAnnouncementsPage = () => import('../../pages/GovAnnouncementsPage');
export const loadAdministrationWorkspacePage = () => import('../../pages/AdministrationWorkspacePage');
export const loadGovAccountPage = () => import('../../pages/GovAccountPage');
export const loadGovReportsMapPage = () => import('../../pages/GovReportsMapPage');
export const loadGovProjectsPage = () => import('../../pages/GovProjectsPage');
export const loadOboInspectionsPage = () => import('../../pages/OboInspectionsPage');
export const loadGovDivisionPage = () => import('../../pages/GovDivisionPage');
export const loadPositionDashboard = () => import('../../pages/PositionDashboard');
export const loadFieldWorkspacePage = () => import('../../pages/FieldWorkspacePage');
export const loadGovReportDetailPage = () => import('../../pages/GovReportDetailPage');
export const loadGovAssetDetailPage = () => import('../../pages/GovAssetDetailPage');
export const loadGovAnnouncementEditor = () => import('../../pages/GovAnnouncementEditor');
export const loadGovNotificationDeliveryPage = () => import('../../pages/GovNotificationDeliveryPage');
export const loadGovFinancialHistoryPage = () => import('../../pages/GovFinancialHistoryPage');
export const loadGovernmentWorkspaceRoute = () => import('../../pages/GovernmentWorkspaceRoute');

function runPreload(loader) {
    if (typeof loader !== 'function') return;
    loader().catch(() => {});
}

/**
 * Prefetches both the route JS chunk and primary GET payload on sidebar hover,
 * focus, or pointerdown so route transitions render populated on frame 1.
 */
export function prefetchGovDestination(to) {
    if (!to) return;
    const [rawPathname = '', rawSearch = ''] = String(to).split('?');
    const pathname = rawPathname.toLowerCase();
    const params = new URLSearchParams(rawSearch);
    const view = params.get('view') || params.get('tab');

    if (pathname === '/gov/overview') {
        runPreload(loadGovOverviewPage);
        prefetchGovernmentData('/api/gov/overview');
        return;
    }

    if (['/gov/dashboard', '/gov/my-dashboard', '/gov/my-work', '/gov/today'].includes(pathname)) {
        runPreload(loadGovTodayPage);
        prefetchGovernmentData('/api/gov/operations/today');
        return;
    }

    if (pathname === '/gov/reports') {
        runPreload(loadGovReportsDashboard);
        prefetchReportsCached('');
        return;
    }

    if (pathname === '/gov/work-orders') {
        runPreload(loadWorkOrdersPage);
        prefetchGovernmentData('/api/gov/work-order-workspace?page=1&view=all&search=');
        return;
    }

    if (pathname === '/field' || pathname === '/gov/field') {
        runPreload(loadFieldWorkspacePage);
        return;
    }

    if (pathname === '/gov/assets') {
        runPreload(loadGovAssetsPage);
        prefetchGovernmentData('/api/gov/asset-workspace?page=1&search=');
        prefetchGovernmentData('/api/gov/asset-permissions');
        return;
    }

    if (pathname === '/gov/records-workspace' || pathname === '/gov/records') {
        runPreload(loadGovernmentWorkspaceRoute);
        runPreload(loadRecordsWorkspacePage);
        prefetchGovernmentData('/api/gov/records-workspace/permissions');
        return;
    }

    if (pathname === '/gov/insights' || pathname === '/gov/analytics' || pathname === '/gov/predictive') {
        runPreload(loadGovernmentWorkspaceRoute);
        if (view === 'predictive' || pathname === '/gov/predictive') {
            runPreload(loadPredictiveMaintenancePage);
        } else {
            runPreload(loadGovAnalyticsPage);
            prefetchGovernmentData('/api/gov/service-insights?days=90');
        }
        return;
    }

    if (pathname === '/gov/announcements') {
        runPreload(loadGovAnnouncementsPage);
        prefetchGovernmentData('/api/gov/announcements/permissions');
        prefetchGovernmentData('/api/gov/announcements?page=1&limit=15&q=');
        return;
    }

    if (pathname === '/gov/administration') {
        runPreload(loadGovernmentWorkspaceRoute);
        runPreload(loadAdministrationWorkspacePage);
        prefetchGovernmentData('/api/admin/access');
        prefetchGovernmentData('/api/admin/staff?search=&status=all&page=1&page_size=15');
        prefetchGovernmentData('/api/admin/staff-options');
        return;
    }

    if (pathname === '/gov/account') {
        runPreload(loadGovAccountPage);
        prefetchGovernmentData('/api/gov/account');
    }
}
