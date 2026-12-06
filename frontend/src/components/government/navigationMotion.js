import {
    gsap,
    dur,
    isMotionDisabled,
    isDesktopViewport,
    killActivePageMotion,
    measureContentBox,
    setSidebarPillHandoff,
} from './govMotion';

let pendingNavigation;

const EXIT_CARD_SELECTOR = [
    '.gov-overview-welcome',
    '.gov-bi-kpi:not(.gov-bi-skeleton)',
    '.gov-bi-panel',
    '.gov-bi-footer',
    '.gov-overview-tile',
    '.gov-overview-section',
    '.gov-summary-line',
    '.gov-record-table',
    '.gov-record-detail',
    '.gov-reports-table-surface',
    '.reports-narrow-queue',
    '.report-map-stage',
    '.predictive-data-details',
    '.gov-work-report-docket',
    '.gov-account-hero',
    '.gov-account-card',
    '.report-docket',
].join(', ');

/**
 * Fallback live sidebar stretch when <GovSidebar> is mounted outside the
 * persistent shell (e.g. standalone legacy route or /field).
 */
function startLiveSidebarStretch(nav, source, destination) {
    const startBox = measureContentBox(nav, source, 14);
    const totalW = Math.max(nav.scrollWidth, nav.clientWidth);
    const totalH = Math.max(nav.scrollHeight, nav.clientHeight);
    const startedAt = performance.now();

    const indicator = document.createElement('span');
    indicator.className = 'gov-sidebar-motion-indicator';
    indicator.setAttribute('aria-hidden', 'true');
    Object.assign(indicator.style, {
        width: `${totalW}px`,
        height: `${totalH}px`,
        opacity: '1',
    });

    nav.prepend(indicator);
    nav.dataset.sidebarMotion = '';
    source.dataset.sidebarLeavingActive = '';

    const proxy = { ...startBox };
    const applyClip = () => {
        const t = Math.max(0, proxy.top);
        const l = Math.max(0, proxy.left);
        const r = Math.max(0, totalW - proxy.right);
        const b = Math.max(0, totalH - proxy.bottom);
        indicator.style.clipPath = `inset(${t.toFixed(2)}px ${r.toFixed(2)}px ${b.toFixed(2)}px ${l.toFixed(2)}px round ${proxy.radius}px)`;
    };
    applyClip();

    let tweens = [];
    let currentDest = destination;

    function stretchTo(nextDest) {
        for (const t of tweens) t.kill();
        tweens = [];
        if (currentDest && currentDest !== nextDest) {
            delete currentDest.dataset.sidebarPendingActive;
        }
        currentDest = nextDest;
        currentDest.dataset.sidebarPendingActive = '';
        const endBox = measureContentBox(nav, currentDest, 14);
        const movingDown = endBox.top >= proxy.top;
        const leadProp = movingDown ? 'bottom' : 'top';
        const trailProp = movingDown ? 'top' : 'bottom';
        tweens = [
            gsap.to(proxy, { [leadProp]: endBox[leadProp], duration: dur(0.36), ease: 'power3.out', onUpdate: applyClip }),
            gsap.to(proxy, { [trailProp]: endBox[trailProp], duration: dur(0.55), ease: 'power3.inOut', onUpdate: applyClip }),
            gsap.to(proxy, { left: endBox.left, right: endBox.right, duration: dur(0.45), ease: 'power3.inOut', onUpdate: applyClip }),
        ];
    }

    stretchTo(destination);

    return {
        retarget: stretchTo,
        handoff: () => ({
            startBox,
            startedAt,
            scrollTop: nav.scrollTop,
        }),
        stop: () => {
            for (const t of tweens) t.kill();
            indicator.remove();
            delete nav.dataset.sidebarMotion;
            delete source.dataset.sidebarLeavingActive;
            if (currentDest) delete currentDest.dataset.sidebarPendingActive;
        },
    };
}

export function transitionGovernmentNavigation(event, item, navigate, state) {
    if (pendingNavigation && pendingNavigation.fromLocation !== window.location.href) {
        pendingNavigation.cancel(false);
        pendingNavigation = undefined;
    }

    const destination = event.currentTarget;
    const workspace = destination.closest('.gov-experience');
    if (
        !state
        || !workspace
        || (!item.to.startsWith('/gov/') && item.to !== '/field')
        || destination.closest('dialog, [role="dialog"]')
        || isMotionDisabled()
        || !isDesktopViewport()
    ) return;

    const nav = destination.closest('.gov-sidebar-nav');

    // Rapid multi-click: retarget the already-running exit smoothly instead of
    // cancelling and flashing the outgoing page back to opacity 1.
    if (pendingNavigation) {
        event.preventDefault();
        if (destination === pendingNavigation.source) {
            const active = pendingNavigation;
            pendingNavigation = undefined;
            active.cancel(true);
            return;
        }
        if (pendingNavigation.currentDest !== destination) {
            delete pendingNavigation.currentDest.dataset.sidebarPendingActive;
            destination.dataset.sidebarPendingActive = '';
            pendingNavigation.currentDest = destination;
            if (pendingNavigation.persistentController) {
                pendingNavigation.persistentController.moveTo(destination);
            } else {
                pendingNavigation.pillStretch?.retarget(destination);
            }
        }
        pendingNavigation.latestItem = item;
        pendingNavigation.latestState = state;
        pendingNavigation.latestKeyboard = event.detail === 0;
        return;
    }

    const pane = workspace.querySelector(
        '.gov-page-content, .gov-reports-queue-layout, .gov-position-workspace .gov-workspace > main, .field-app',
    );
    const source = nav?.querySelector('[aria-current="page"]');
    if (!pane || !source || source === destination) return;

    event.preventDefault();
    killActivePageMotion();

    const fromLocation = window.location.href;
    const dir = state.sidebarDirection === 'backward' ? -1 : 1;

    workspace.dataset.sidebarLeaving = '';

    const persistentController = nav.__govPillController || null;
    let pillStretch = null;

    if (persistentController) {
        source.dataset.sidebarLeavingActive = '';
        destination.dataset.sidebarPendingActive = '';
        persistentController.moveTo(destination);
    } else {
        pillStretch = startLiveSidebarStretch(nav, source, destination);
    }

    // Tendly yu() exit: visible cards stagger out (0.18s power2.in), headers lift (0.15s power1.in),
    // and pane shifts horizontally (-dir * 18, no container opacity wipe).
    const vh = window.innerHeight;
    const exitCards = Array.from(workspace.querySelectorAll(EXIT_CARD_SELECTOR))
        .filter(el => {
            if (el.offsetParent === null) return false;
            const rect = el.getBoundingClientRect();
            return rect.bottom > 0 && rect.top < vh;
        })
        .slice(0, 6);
    const exitHeaders = workspace.querySelectorAll('.gov-page-heading > *, .gov-page-actions, .gov-view-tabs');

    const exitTl = gsap.timeline();

    if (exitCards.length) {
        exitTl.to(exitCards, {
            opacity: 0,
            y: -6,
            x: -dir * 10,
            duration: dur(0.15),
            ease: 'power2.in',
            stagger: 0.008,
            force3D: true,
            overwrite: true,
        }, 0);
    }

    if (exitHeaders.length) {
        exitTl.to(exitHeaders, {
            opacity: 0,
            y: -6,
            duration: dur(0.13),
            ease: 'power1.in',
            force3D: true,
            overwrite: true,
        }, 0);
    }

    exitTl.to(pane, {
        x: -dir * 16,
        duration: dur(0.15),
        ease: 'power2.in',
        force3D: true,
        overwrite: true,
    }, 0);

    const job = {
        workspace,
        nav,
        source,
        currentDest: destination,
        latestItem: item,
        latestState: state,
        latestKeyboard: event.detail === 0,
        fromLocation,
        persistentController,
        pillStretch,
        exitTl,
        cancel(restore = true) {
            delete workspace.dataset.sidebarLeaving;
            if (persistentController) {
                delete source.dataset.sidebarLeavingActive;
                delete job.currentDest?.dataset.sidebarPendingActive;
                if (restore) {
                    persistentController.moveTo(source);
                }
            } else {
                pillStretch?.stop();
            }
            exitTl.kill();
            if (restore) {
                setSidebarPillHandoff(null);
                gsap.set([pane, ...exitCards, ...exitHeaders], { clearProps: 'transform,opacity' });
            }
        },
    };
    pendingNavigation = job;

    exitTl.eventCallback('onComplete', () => {
        if (pendingNavigation !== job) return;
        pendingNavigation = undefined;
        if (
            job.currentDest.isConnected
            && job.currentDest.getAttribute('href') === job.latestItem.to
            && window.location.href === job.fromLocation
        ) {
            if (pillStretch) {
                setSidebarPillHandoff({ ...pillStretch.handoff(), toId: job.latestItem.id });
            }
            navigate(job.latestItem.to, { state: { ...job.latestState, sidebarKeyboard: job.latestKeyboard } });
            job.cancel(false);
        } else {
            job.cancel(true);
        }
    });
}
