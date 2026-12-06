import { Suspense, createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Outlet, useLocation, useNavigationType } from 'react-router-dom';
import GovSidebar from '../GovSidebar';
import GovUserDropdown from '../GovUserDropdown';
import { getAuthToken, getAuthUser } from '../../utils/authSession';
import { animatePageEnter, animateShellMount, attachWorkspaceInteractions, observeContentArrival } from './govMotion';
import './gov-workspace.css';

const EMPTY_SLOTS = {
    decoration: undefined,
    footer: undefined,
    accessPending: false,
    workspaceClass: '',
};

const DEFAULT_SIDEBAR_DECORATION = (
    <div className="gov-sidebar-art gov-overview-sidebar-art" aria-hidden="true">
        <img src="/caloocan-skyline-illustration.png" alt="" width="238" height="80" />
    </div>
);

const GovPersistentShellContext = createContext(null);

export function useGovPersistentShell() {
    return useContext(GovPersistentShellContext);
}

export default function GovPersistentShell() {
    const location = useLocation();
    const navigationType = useNavigationType();
    const token = getAuthToken();
    const user = getAuthUser();
    const hostRef = useRef(null);
    const viewportRef = useRef(null);
    const [slots, setSlotsState] = useState(EMPTY_SLOTS);

    const setSlots = useCallback((next = {}) => {
        setSlotsState(prev => (
            prev.decoration === next.decoration
            && prev.footer === next.footer
            && prev.accessPending === Boolean(next.accessPending)
            && prev.workspaceClass === (next.workspaceClass || '')
                ? prev
                : {
                    decoration: next.decoration,
                    footer: next.footer,
                    accessPending: Boolean(next.accessPending),
                    workspaceClass: next.workspaceClass || '',
                }
        ));
    }, []);

    const resetSlots = useCallback(() => {
        setSlotsState(EMPTY_SLOTS);
    }, []);

    const contextValue = useMemo(() => ({ setSlots, resetSlots }), [setSlots, resetSlots]);
    const isGovAuthenticated = Boolean(token && user && user.role !== 'resident');
    const direction = navigationType === 'PUSH' ? location.state?.sidebarDirection : undefined;
    const routeKey = `${location.pathname}${location.search}`;
    const defaultFooter = useMemo(
        () => (slots.accessPending
            ? <div className="gov-sidebar-account-placeholder" aria-hidden="true"><span className="gov-placeholder"/><span className="gov-placeholder"/></div>
            : <GovUserDropdown currentUser={user} inSidebar />),
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [slots.accessPending, user?.id, user?.full_name, user?.avatar_url, user?.updated_at],
    );
    const resolvedDecoration = slots.decoration === undefined ? DEFAULT_SIDEBAR_DECORATION : slots.decoration;
    const resolvedFooter = slots.footer === undefined ? defaultFooter : slots.footer;

    useEffect(() => {
        if (!isGovAuthenticated || !hostRef.current) return undefined;
        return attachWorkspaceInteractions(hostRef.current);
    }, [isGovAuthenticated]);

    useLayoutEffect(() => {
        const el = hostRef.current;
        if (!isGovAuthenticated || !el) return undefined;
        if (viewportRef.current) {
            viewportRef.current.scrollTop = 0;
        }
        const shellTl = animateShellMount(el);
        const pageTl = animatePageEnter(el, direction);
        const stopArrival = observeContentArrival(el);
        return () => {
            stopArrival();
            shellTl?.kill();
            pageTl?.kill();
        };
    }, [isGovAuthenticated, routeKey, direction]);

    if (!isGovAuthenticated) {
        return <Outlet />;
    }

    return (
        <GovPersistentShellContext.Provider value={contextValue}>
            <div
                ref={hostRef}
                className={`gov-experience gov-persistent-shell ${slots.workspaceClass}`}
                data-sidebar-direction={direction}
            >
                <div className="gov-persistent-shell__nav">
                    <GovSidebar
                        currentUser={user}
                        responsive={false}
                        decoration={resolvedDecoration}
                        footer={resolvedFooter}
                        accessPending={slots.accessPending}
                    />
                </div>
                <div ref={viewportRef} className="gov-persistent-shell__viewport">
                    <Suspense fallback={<div className="gov-page-suspense" aria-busy="true" />}>
                        <Outlet />
                    </Suspense>
                </div>
            </div>
        </GovPersistentShellContext.Provider>
    );
}
