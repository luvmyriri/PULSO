import React, { Suspense, lazy, useEffect } from 'react';
import { BrowserRouter, Routes, Route, Navigate, useLocation, useSearchParams } from 'react-router-dom';
import { ThemeProvider } from './contexts/ThemeContext';
import { GoogleMapsProvider } from './contexts/GoogleMapsContext';

import {
    loadFieldWorkspacePage,
    loadGovAccountPage,
    loadGovAnnouncementEditor,
    loadGovAnnouncementsPage,
    loadGovAssetDetailPage,
    loadGovAssetsPage,
    loadGovFinancialHistoryPage,
    loadGovNotificationDeliveryPage,
    loadGovOverviewPage,
    loadGovProjectsPage,
    loadGovReportDetailPage,
    loadGovReportsDashboard,
    loadGovReportsMapPage,
    loadGovTodayPage,
    loadGovernmentWorkspaceRoute,
    loadOboInspectionsPage,
    loadPositionDashboard,
    loadWorkOrdersPage,
} from './components/government/routePrefetch';
import GovModuleGate       from './components/government/GovModuleGate';
import GovPersistentShell  from './components/government/GovPersistentShell';
import GovAssistant        from './components/government/GovAssistant';
import { GovAssistantProvider } from './components/government/GovAssistantHost';
import ProtectedRoute, {
    GOV_ROLES,
    EXECUTIVE_ROLES,
    SENIOR_ROLES,
    INSPECTOR_ROLES,
    FIELD_ROLES,
    PROCUREMENT_ROLES,
} from './components/ProtectedRoute';
import ErrorBoundary from './components/ErrorBoundary';
import ScrollToTop from './components/ScrollToTop';
import { initAuthSession, getAuthToken, getAuthUser } from './utils/authSession';
import { isInstalledApp, isNativeAndroid } from './utils/appContext';
import { guestClaimFromLocation } from './utils/guestReportClaim';
import NativeAndroidShell from './components/mobile/NativeAndroidShell';
import NativeResidentLanding from './components/mobile/NativeResidentLanding';
import './index.css';
import './resident/evangelista.css';

const GovLanding = lazy(() => import('./pages/GovLanding'));
const Landing = lazy(() => import('./pages/Landing'));
const Login = lazy(() => import('./pages/Login'));
const NativeSecurityCheckPage = lazy(() => import('./pages/NativeSecurityCheckPage'));
const AccountRegistration = lazy(() => import('./pages/AccountRegistration'));
const ResetPassword = lazy(() => import('./pages/ResetPassword'));
const ReportWizardPage = lazy(() => import('./pages/ReportWizardPage'));
const ReportSuccessPage = lazy(() => import('./pages/ReportSuccessPage'));
const PublicTrackPage = lazy(() => import('./pages/PublicTrackPage'));
const ResidentDashboard = lazy(() => import('./pages/ResidentDashboard'));
const MobileAppTutorial = lazy(() => import('./components/mobile/MobileAppTutorial'));
const DevAppPreviewPage = lazy(() => import('./pages/DevAppPreviewPage'));
const PublicUpdatesPage = lazy(() => import('./pages/PublicUpdatesPage'));
const StaffPasswordPage = lazy(() => import('./pages/StaffPasswordPage'));

const GovNotificationDeliveryPage = lazy(loadGovNotificationDeliveryPage);
const GovFinancialHistoryPage = lazy(loadGovFinancialHistoryPage);
const GovAccountPage = lazy(loadGovAccountPage);
const PositionDashboard = lazy(loadPositionDashboard);
const OboInspectionsPage = lazy(loadOboInspectionsPage);
const GovReportsMapPage = lazy(loadGovReportsMapPage);
const GovProjectsPage = lazy(loadGovProjectsPage);
const GovReportsDashboard = lazy(loadGovReportsDashboard);
const GovTodayPage = lazy(loadGovTodayPage);
const GovOverviewPage = lazy(loadGovOverviewPage);
const GovReportDetailPage = lazy(loadGovReportDetailPage);
const WorkOrdersPage = lazy(loadWorkOrdersPage);
const GovAssetsPage = lazy(loadGovAssetsPage);
const GovAssetDetailPage = lazy(loadGovAssetDetailPage);
const GovAnnouncementsPage = lazy(loadGovAnnouncementsPage);
const GovAnnouncementEditor = lazy(loadGovAnnouncementEditor);
const GovernmentWorkspaceRoute = lazy(loadGovernmentWorkspaceRoute);
const FieldWorkspacePage = lazy(loadFieldWorkspacePage);

// Purge any stale persistent credentials from localStorage
initAuthSession();

// Convenience wrappers so the JSX below stays readable
const AnyAuth    = ({ children }) => <ProtectedRoute>{children}</ProtectedRoute>;
const GovOnly    = ({ children, modulePending }) => <ProtectedRoute allowedRoles={GOV_ROLES} modulePending={modulePending}>{children}</ProtectedRoute>;
const ExecOnly   = ({ children }) => <ProtectedRoute allowedRoles={EXECUTIVE_ROLES}>{children}</ProtectedRoute>;
const SeniorOnly = ({ children }) => <ProtectedRoute allowedRoles={SENIOR_ROLES}>{children}</ProtectedRoute>;
const InspOnly   = ({ children }) => <ProtectedRoute allowedRoles={INSPECTOR_ROLES}>{children}</ProtectedRoute>;
const FieldOnly  = ({ children }) => <ProtectedRoute allowedRoles={FIELD_ROLES}>{children}</ProtectedRoute>;
const ProcOnly   = ({ children }) => <ProtectedRoute allowedRoles={PROCUREMENT_ROLES}>{children}</ProtectedRoute>;
const AdminOnly  = ({ children }) => <ProtectedRoute allowedRoles={null} requiredPermission={{module:'admin',action:'view'}}>{children}</ProtectedRoute>;
const DispatchOp = ({ children }) => <ProtectedRoute allowedRoles={['admin_clerk', 'dispatcher', ...SENIOR_ROLES, ...FIELD_ROLES]}>{children}</ProtectedRoute>;
const OBOOnly    = ({ children }) => <ProtectedRoute allowedRoles={['admin_clerk', 'records_officer', ...INSPECTOR_ROLES]}>{children}</ProtectedRoute>;

function DeliveryBookmark() {
    const [params]=useSearchParams();
    const next=new URLSearchParams(params);
    const view=next.get('view');
    if(['design','analysis'].includes(view)) next.set('view','planning');
    else if(view==='surveys') next.set('view','assessment');
    else if(['procurement','quantities','estimation'].includes(view)) return <Navigate to={`/gov/financial-history?${next}`} replace/>;
    else if(!['all','open','assessment','planning','waiting','for_review','completed','historical'].includes(view)) next.delete('view');
    next.delete('tab');
    return <Navigate to={`/gov/projects?${next}`} replace/>;
}

// Resident = non-gov account
const ResidentOnly = ({ children }) => (
    <ProtectedRoute allowedRoles={['resident']}>{children}</ProtectedRoute>
);
const ResidentSurface = ({ children }) => (
    <div className="evangelista-resident">
        {children}
        <ScrollToTop />
    </div>
);

function authenticatedDestination() {
    const token = getAuthToken();
    const user = getAuthUser();
    if (!token || !user) return null;
    try {
        const encoded = token.split('.')[1]?.replace(/-/g, '+').replace(/_/g, '/');
        if (!encoded) return null;
        const claims = JSON.parse(window.atob(encoded.padEnd(Math.ceil(encoded.length / 4) * 4, '=')));
        if (!Number.isFinite(claims.exp) || claims.exp * 1000 <= Date.now()) return null;
    } catch {
        return null;
    }
    if (user.role === 'resident') return '/dashboard';
    return '/gov/my-dashboard';
}

function ResidentEntry({ trackingRoute = false }) {
    const destination = authenticatedDestination();
    if (isNativeAndroid()) return <NativeResidentLanding residentSignedIn={destination === '/dashboard'} trackingRoute={trackingRoute} />;
    if (isInstalledApp() && destination) return <Navigate to={destination} replace />;
    return <Landing />;
}

function AuthEntry({ children }) {
    const location = useLocation();
    const destination = authenticatedDestination();
    const claim = destination === '/dashboard' && guestClaimFromLocation(location);
    if (claim) return <Navigate to="/dashboard?tab=reports" state={{ claim }} replace />;
    if (destination) return <Navigate to={destination} replace />;
    return children;
}

function App() {
    const PlatformShell = isNativeAndroid() ? NativeAndroidShell : React.Fragment;

    useEffect(() => {
        // The first-HTML splash must leave even when an authenticated entry
        // redirects before Landing mounts.
        document.getElementById('pulso-initial-splash')?.remove();
    }, []);

    return (
        <ThemeProvider>
            <GoogleMapsProvider>
                <BrowserRouter>
                <PlatformShell>
                <ErrorBoundary>
                    <GovAssistantProvider>
                    <Suspense fallback={null}>
                    <Routes>
                        {/* ── PUBLIC RESIDENT ROUTES ─────────────────────────── */}
                        <Route path="/mobile/security-check" element={<NativeSecurityCheckPage />} />
                        <Route path="/"               element={<ResidentSurface><ResidentEntry /></ResidentSurface>} />
                        <Route path="/resident-home"  element={isNativeAndroid() ? <Navigate to="/" replace /> : <ResidentSurface><Landing directLanding /></ResidentSurface>} />
                        <Route path="/tutorial"       element={<ResidentSurface><MobileAppTutorial replayMode={true} /></ResidentSurface>} />
                        <Route path="/report"         element={<ResidentSurface><ReportWizardPage /></ResidentSurface>} />
                        <Route path="/report/success" element={<ResidentSurface><ReportSuccessPage /></ResidentSurface>} />
                        <Route path="/track"          element={<ResidentSurface>{isNativeAndroid() ? <ResidentEntry trackingRoute /> : <PublicTrackPage />}</ResidentSurface>} />
                        <Route path="/updates" element={<PublicUpdatesPage />} />
                        <Route path="/updates/:updateId" element={<PublicUpdatesPage />} />
                        <Route path="/login"          element={<AuthEntry><ResidentSurface><Login /></ResidentSurface></AuthEntry>} />
                        <Route path="/register"       element={<AuthEntry><ResidentSurface><AccountRegistration /></ResidentSurface></AuthEntry>} />
                        <Route path="/reset-password" element={<ResidentSurface><ResetPassword /></ResidentSurface>} />
                        <Route path="/gov"            element={<AuthEntry><GovLanding /></AuthEntry>} />
                        <Route path="/gov/activate" element={<StaffPasswordPage />} />
                        <Route path="/field" element={
                            <FieldOnly><FieldWorkspacePage /></FieldOnly>
                        } />

                        {/* ── TEST-ONLY APP PREVIEW ─────────────────────────── */}
                        <Route path="/dev/app-preview" element={<DevAppPreviewPage />} />

                        {/* ── RESIDENT PORTAL ────────────────────────────────── */}
                        {/* Residents ONLY portal access */}
                        <Route path="/dashboard/*" element={
                            <ResidentOnly><ResidentSurface><ResidentDashboard /></ResidentSurface></ResidentOnly>
                        } />

                        {/* ── PERSISTENT GOVERNMENT WORKSPACE SHELL ─────────── */}
                        <Route element={<GovPersistentShell />}>
                        <Route path="/gov/account" element={<ProtectedRoute governmentOnly><GovAccountPage /></ProtectedRoute>} />

                        {/* ── GOVERNMENT — UNIFIED MY WORK LANDING ── */}
                        <Route path="/gov/dashboard" element={
                            <GovOnly><GovTodayPage /></GovOnly>
                        } />
                        <Route path="/gov/my-dashboard" element={
                            <GovOnly><GovTodayPage /></GovOnly>
                        } />
                        <Route path="/gov/field" element={
                            <Navigate to="/field" replace />
                        } />
                        <Route path="/gov/my-work" element={
                            <GovOnly><GovTodayPage /></GovOnly>
                        } />
                        <Route path="/gov/today" element={
                            <GovOnly><GovTodayPage /></GovOnly>
                        } />
                        <Route path="/gov/overview" element={
                            <GovOnly modulePending={<GovOverviewPage accessPending />}><GovOverviewPage /></GovOnly>
                        } />

                        {/* Consolidated government workspaces */}
                        <Route path="/gov/operations" element={
                            <GovOnly><GovernmentWorkspaceRoute workspace="operations" /></GovOnly>
                        } />
                        <Route path="/gov/records-workspace" element={
                            <GovOnly><GovModuleGate module="records"><GovernmentWorkspaceRoute workspace="records" /></GovModuleGate></GovOnly>
                        } />
                        <Route path="/gov/insights" element={
                            <GovOnly><GovernmentWorkspaceRoute workspace="insights" /></GovOnly>
                        } />
                        <Route path="/gov/administration" element={
                            <AdminOnly><GovernmentWorkspaceRoute workspace="administration" /></AdminOnly>
                        } />

                        {/* ── CITIZEN REPORTS & FULL DOCKET ────────────────────────── */}
                        <Route path="/gov/reports" element={
                            <GovOnly><GovReportsDashboard /></GovOnly>
                        } />
                        <Route path="/gov/reports/:reportId" element={
                            <GovOnly><GovReportDetailPage /></GovOnly>
                        } />
                        <Route path="/gov/citizen-reports" element={
                            <Navigate to="/gov/reports" replace />
                        } />

                        {/* ── COMMAND CENTER & GIS MAP ────────────────────────── */}
                        <Route path="/dispatcher" element={
                            <DispatchOp><Navigate to="/gov/operations?view=dispatch" replace /></DispatchOp>
                        } />
                        <Route path="/gov/map" element={
                            <GovOnly><GovReportsMapPage /></GovOnly>
                        } />
                        <Route path="/gov/position-queue" element={
                            <GovOnly><PositionDashboard /></GovOnly>
                        } />

                        {/* ── EXEC MANAGEMENT DASHBOARD ──────────────────────── */}
                        {/*   Senior roles + executive                            */}
                        <Route path="/management" element={
                            <SeniorOnly><Navigate to="/gov/insights?view=overview" replace /></SeniorOnly>
                        } />

                        {/* ── DIVISION SUB-PAGES ──────────────────────────────── */}

                        {/* Work Orders — all gov staff can view */}
                        <Route path="/gov/work-orders" element={
                            <GovOnly><WorkOrdersPage /></GovOnly>
                        } />

                        {/* Physical Infrastructure Assets Register */}
                        <Route path="/gov/assets" element={
                            <GovOnly><GovAssetsPage /></GovOnly>
                        } />
                        <Route path="/gov/assets/:assetId" element={
                            <GovOnly><GovAssetDetailPage /></GovOnly>
                        } />

                        <Route path="/gov/notification-deliveries" element={<GovOnly><GovNotificationDeliveryPage/></GovOnly>}/>
                        {/* Governed Updates & Announcements */}
                        <Route path="/gov/announcements" element={
                            <GovOnly><GovAnnouncementsPage /></GovOnly>
                        } />
                        <Route path="/gov/announcements/new" element={
                            <GovOnly><GovAnnouncementEditor /></GovOnly>
                        } />
                        <Route path="/gov/announcements/:announcementId/edit" element={
                            <GovOnly><GovAnnouncementEditor /></GovOnly>
                        } />

                        {/* Keep delivery bookmarks on the server-backed project registry. */}
                        <Route path="/gov/delivery" element={
                            <GovOnly><DeliveryBookmark /></GovOnly>
                        } />
                        <Route path="/gov/financial-history" element={<GovOnly><GovFinancialHistoryPage/></GovOnly>}/>

                        {/* Legacy planning links preserve bookmarks and open the matching workspace view */}
                        <Route path="/gov/projects" element={
                            <GovOnly><GovProjectsPage /></GovOnly>
                        } />

                        {/* Process Timeline — all gov staff */}
                        <Route path="/gov/timeline" element={
                            <GovOnly><Navigate to="/gov/records-workspace?view=timeline" replace /></GovOnly>
                        } />

                        {/* Audit Logs — senior roles only */}
                        <Route path="/gov/audit-logs" element={
                            <SeniorOnly><Navigate to="/gov/records-workspace?view=audit" replace /></SeniorOnly>
                        } />

                        {/* OBO Inspections — inspectors, clerks, records, exec */}
                        <Route path="/gov/obo" element={
                            <OBOOnly><OboInspectionsPage /></OBOOnly>
                        } />

                        {/* Procurement — proj engineers, estimators, admin, exec */}
                        <Route path="/gov/procurement" element={
                            <ProcOnly><Navigate to="/gov/delivery?view=procurement" replace /></ProcOnly>
                        } />

                        {/* Records — administrative division + exec */}
                        <Route path="/gov/records" element={
                            <ProtectedRoute allowedRoles={['admin_officer', 'admin_clerk', 'records_officer', ...EXECUTIVE_ROLES]}>
                                <Navigate to="/gov/records-workspace?view=registry" replace />
                            </ProtectedRoute>
                        } />

                        {/* Document Registry — all gov staff */}
                        <Route path="/gov/document-registry" element={
                            <GovOnly><Navigate to="/gov/records-workspace?view=documents" replace /></GovOnly>
                        } />


                        {/* Reports Archive — admin staff + exec */}
                        <Route path="/gov/reports-archive" element={
                            <SeniorOnly><Navigate to="/gov/operations?view=closed" replace /></SeniorOnly>
                        } />

                        {/* Design Requests — design division + exec */}
                        <Route path="/gov/design-requests" element={
                            <ProtectedRoute allowedRoles={['design_engineer', 'cad_operator', 'division_chief', ...EXECUTIVE_ROLES]}>
                                <Navigate to="/gov/delivery?view=design" replace />
                            </ProtectedRoute>
                        } />

                        {/* Structural Analysis — design + exec */}
                        <Route path="/gov/analysis" element={
                            <ProtectedRoute allowedRoles={['design_engineer', 'division_chief', ...EXECUTIVE_ROLES]}>
                                <Navigate to="/gov/delivery?view=analysis" replace />
                            </ProtectedRoute>
                        } />

                        {/* Field Surveys — survey/construction division + exec */}
                        <Route path="/gov/surveys" element={
                            <ProtectedRoute allowedRoles={['project_engineer', 'estimator', 'division_chief', ...EXECUTIVE_ROLES]}>
                                <Navigate to="/gov/delivery?view=surveys" replace />
                            </ProtectedRoute>
                        } />

                        {/* Bill of Quantities — estimators, engineers, exec */}
                        <Route path="/gov/boq" element={
                            <ProcOnly><Navigate to="/gov/delivery?view=quantities" replace /></ProcOnly>
                        } />

                        {/* Cost Estimation — estimators, project engineers, exec */}
                        <Route path="/gov/estimation" element={
                            <ProtectedRoute allowedRoles={['estimator', 'project_engineer', 'division_chief', ...EXECUTIVE_ROLES]}>
                                <Navigate to="/gov/delivery?view=estimation" replace />
                            </ProtectedRoute>
                        } />

                        {/* User / Role Management — admin + exec only */}
                        <Route path="/gov/users" element={
                            <AdminOnly><Navigate to="/gov/administration?view=staff" replace /></AdminOnly>
                        } />

                        {/* Resident Account Management — admin + exec only */}
                        <Route path="/gov/residents" element={
                            <AdminOnly><Navigate to="/gov/administration?view=residents" replace /></AdminOnly>
                        } />

                        {/* System Settings — admin + exec only */}
                        <Route path="/gov/settings" element={
                            <AdminOnly><Navigate to="/gov/administration?view=settings&tab=settings" replace /></AdminOnly>
                        } />

                        {/* Service Insights & Maintenance Review — all gov staff */}
                        <Route path="/gov/analytics" element={
                            <GovOnly><GovernmentWorkspaceRoute workspace="insights" /></GovOnly>
                        } />
                        <Route path="/gov/bi" element={
                            <GovOnly><Navigate to="/gov/insights?view=analytics&tab=analytics" replace /></GovOnly>
                        } />

                        {/* Predictive Maintenance Engine — all gov staff */}
                        <Route path="/gov/predictive" element={
                            <GovOnly><Navigate to="/gov/insights?view=predictive&tab=predictive" replace /></GovOnly>
                        } />

                        {/* Tactical Advisories — all gov staff */}
                        <Route path="/gov/advisories" element={
                            <GovOnly><Navigate to="/gov/announcements" replace /></GovOnly>
                        } />
                        </Route>

                        {/* ── 404 FALLBACK ────────────────────────────────────── */}
                        <Route path="*" element={<Navigate to="/" replace />} />
                    </Routes>
                    </Suspense>
                    <GovAssistant />
                    </GovAssistantProvider>
                </ErrorBoundary>

                <ScrollToTop />
                </PlatformShell>
            </BrowserRouter>
        </GoogleMapsProvider>
    </ThemeProvider>
    );
}

export default App;
