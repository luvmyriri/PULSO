/**
 * GovSidebar.jsx
 * ─────────────────────────────────────────────────────────────────────────────
 * Unified left navigation sidebar for the PULSO Government Workspace.
 * Reorganized into four operational groups:
 *   1. Workspace (Dashboard, My Work)
 *   2. Operations (Reports, Work Orders, Infrastructure, Records)
 *   3. Insight (Report Analysis, Predictive Maintenance)
 *   4. Public Communication (Updates)
 * ─────────────────────────────────────────────────────────────────────────────
 */

import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { Link, useLocation, useNavigate, useNavigationType } from 'react-router-dom';
import { Menu, X } from 'lucide-react';
import { GOVERNMENT_NAV_GROUPS, matchesGovernmentNavigation } from './government/navigation';
import { prefetchGovDestination } from './government/routePrefetch';
import { transitionGovernmentNavigation } from './government/navigationMotion';
import {
    consumeSidebarPillHandoff,
    createClipPillController,
    dur,
    Flip,
    gsap,
    isMotionDisabled,
} from './government/govMotion';
import { useGovernmentData } from '../utils/governmentApi';
import './gov-sidebar-responsive.css';

export default function GovSidebar({ activeTab, onTabChange, responsive = true, decoration, footer, accessPending = false }) {
    const location = useLocation();
    const navigationType = useNavigationType();
    const navigate = useNavigate();
    const navigation = useGovernmentData(accessPending ? null : '/api/gov/navigation');
    const navigationPending = accessPending || navigation.loading;
    const Brand = accessPending ? 'div' : Link;
    const [mobileOpen, setMobileOpen] = useState(false);
    const mobileDialog = useRef(null);
    const mobileTrigger = useRef(null);
    const desktopSidebar = useRef(null);
    const navRef = useRef(null);
    const collapseBtnRef = useRef(null);
    const pillControllerRef = useRef(null);
    const hoverPrefetchTimerRef = useRef(0);
    useEffect(() => () => {
        if (hoverPrefetchTimerRef.current) clearTimeout(hoverPrefetchTimerRef.current);
    }, []);
    useEffect(() => {
        const el = mobileDialog.current;
        if (!el) return;
        if (mobileOpen && !el.open) el.showModal();
        if (!mobileOpen && el.open) el.close();
    }, [mobileOpen]);

    // Persist collapsed state
    const [storedCollapsed, setIsCollapsed] = useState(() => {
        try {
            return localStorage.getItem('pulso_gov_sidebar_collapsed') === 'true';
        } catch {
            return false;
        }
    });
    const [narrow, setNarrow] = useState(() => window.matchMedia('(max-width:1023px)').matches);
    useEffect(() => {
        const media = window.matchMedia('(max-width:1023px)');
        const update = () => setNarrow(media.matches);
        media.addEventListener('change', update);
        return () => media.removeEventListener('change', update);
    }, []);
    const isCollapsed = storedCollapsed && !narrow;

    const toggleCollapse = (event) => {
        const next = !storedCollapsed;
        function apply() {
            setIsCollapsed(next);
            try {
                localStorage.setItem('pulso_gov_sidebar_collapsed', String(next));
            } catch { /* ignore */ }
        }

        const sidebarEl = event.currentTarget.closest('.gov-sidebar');
        const workspace = event.currentTarget.closest('.gov-experience');
        if (!sidebarEl || !workspace || isMotionDisabled()) {
            apply();
            const icon = sidebarEl?.querySelector('.gov-sidebar-collapse svg');
            if (icon) gsap.set(icon, { rotationY: next ? 180 : 0 });
            return;
        }

        const panelEl = sidebarEl.querySelector(':scope > .gov-sidebar__panel');
        const bodyEl = workspace.querySelector('.gov-persistent-shell__viewport, .gov-core-workspace__body');
        const oldBodyLeft = bodyEl?.getBoundingClientRect().left ?? 0;
        const flipTargets = sidebarEl.querySelectorAll('.gov-sidebar-link > svg, .gov-sidebar-brand img, .gov-sidebar-collapse');
        const foldIcon = sidebarEl.querySelector('.gov-sidebar-collapse svg');
        const fadingOut = sidebarEl.querySelectorAll('.gov-sidebar-link__label, .gov-sidebar-group__label, .gov-sidebar-brand > a > div');
        const ease = 'expo.out';
        const duration = dur(0.62);

        const runMorph = () => {
            const oldW = sidebarEl.offsetWidth;
            const flipState = Flip.getState(flipTargets);
            flushSync(apply);
            gsap.set(fadingOut, { clearProps: 'opacity,transform' });
            const newW = sidebarEl.offsetWidth;
            const maxW = Math.max(oldW, newW);

            if (panelEl && oldW !== newW) {
                const clipFor = w => `inset(0 ${Math.max(0, maxW - w)}px 0 0 round 28px)`;
                gsap.set(panelEl, { width: maxW });
                gsap.fromTo(
                    panelEl,
                    { clipPath: clipFor(oldW) },
                    { clipPath: clipFor(newW), duration, ease, clearProps: 'width,clipPath' },
                );
            }

            const newBodyLeft = bodyEl?.getBoundingClientRect().left ?? oldBodyLeft;
            if (bodyEl && oldBodyLeft !== newBodyLeft) {
                gsap.fromTo(
                    bodyEl,
                    { x: oldBodyLeft - newBodyLeft },
                    { x: 0, duration, ease, clearProps: 'transform' },
                );
            }

            Flip.from(flipState, {
                duration,
                ease,
                scale: true,
                clearProps: 'transform',
            });

            if (foldIcon) {
                gsap.to(foldIcon, {
                    rotationY: next ? 180 : 0,
                    duration: dur(0.55),
                    ease: 'back.out(1.6)',
                });
            }

            const revealing = next
                ? sidebarEl.querySelectorAll('.gov-sidebar-group')
                : sidebarEl.querySelectorAll('.gov-sidebar-link__label, .gov-sidebar-group__label, .gov-sidebar-brand > a > div');
            if (revealing.length) {
                gsap.fromTo(
                    revealing,
                    { opacity: 0, x: next ? 0 : -8 },
                    {
                        opacity: 1,
                        x: 0,
                        duration: dur(0.4),
                        delay: dur(next ? 0.2 : 0.16),
                        stagger: next ? 0.03 : 0.012,
                        ease: 'power3.out',
                        clearProps: 'opacity,transform',
                    },
                );
            }

            requestAnimationFrame(() => {
                const activeLink = navRef.current?.querySelector('.gov-sidebar-link[aria-current="page"]');
                const pillEl = pillControllerRef.current?.pill;
                const accentEl = pillControllerRef.current?.accent;
                const pillTargets = [pillEl, accentEl].filter(Boolean);
                if (activeLink) {
                    pillControllerRef.current?.snap(activeLink);
                    if (pillTargets.length) {
                        const cy = activeLink.offsetTop + activeLink.offsetHeight / 2;
                        if (next) {
                            gsap.fromTo(
                                pillTargets,
                                { opacity: 0, scale: 0.7, transformOrigin: `${activeLink.offsetLeft + activeLink.offsetWidth / 2}px ${cy}px` },
                                { opacity: 1, scale: 1, duration: dur(0.55), ease: 'back.out(1.8)', clearProps: 'transform,transformOrigin' },
                            );
                        } else {
                            const ratio = Math.min(1, Math.max(0.25, (oldW - (newW - activeLink.offsetWidth)) / Math.max(1, activeLink.offsetWidth)));
                            gsap.fromTo(
                                pillTargets,
                                { opacity: 1, scaleX: ratio, transformOrigin: `${activeLink.offsetLeft}px ${cy}px` },
                                { opacity: 1, scaleX: 1, duration, ease, clearProps: 'transform,transformOrigin' },
                            );
                        }
                    }
                }
            });
        };

        if (next && fadingOut.length) {
            gsap.to([
                ...fadingOut,
                ...(pillControllerRef.current?.pill ? [pillControllerRef.current.pill] : []),
                ...(pillControllerRef.current?.accent ? [pillControllerRef.current.accent] : []),
            ], {
                opacity: 0,
                x: -6,
                duration: dur(0.14),
                ease: 'power2.in',
                onComplete: runMorph,
            });
        } else {
            runMorph();
        }
    };

    const permittedItems = GOVERNMENT_NAV_GROUPS.flatMap(group => group.items)
        .filter(item => navigation.data?.modules?.includes(item.id));
    const activeItem = permittedItems.find(item => matchesGovernmentNavigation(item, location))
        || permittedItems.find(item => item.id === activeTab || item.legacyIds?.includes(activeTab));
    const activeIndex = permittedItems.indexOf(activeItem);

    useLayoutEffect(() => {
        const link = desktopSidebar.current?.querySelector('.gov-sidebar-link[aria-current="page"]');
        if (location.state?.sidebarKeyboard && navigationType === 'PUSH'
            && document.activeElement === document.body && link?.getClientRects().length) {
            link.focus({ preventScroll: true });
        }
    }, [activeItem, location.key, location.state, navigationType]);

    // Initialize fold-icon rotationY on mount and bind `[` desktop shortcut.
    useLayoutEffect(() => {
        const icon = collapseBtnRef.current?.querySelector('svg');
        if (icon) gsap.set(icon, { rotationY: isCollapsed ? 180 : 0 });
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    useEffect(() => {
        const onKeyDown = (event) => {
            if ((event.key !== '[' && event.code !== 'BracketLeft')
                || event.shiftKey || event.metaKey || event.ctrlKey || event.altKey) return;
            if (window.innerWidth < 1024) return;
            if (event.target?.closest?.('input, textarea, select, [contenteditable]')) return;
            if (document.querySelector('dialog[open]')) return;
            const btn = collapseBtnRef.current;
            if (!btn || btn.closest('dialog:not([open])') || btn.offsetParent === null) return;
            event.preventDefault();
            btn.click();
        };
        window.addEventListener('keydown', onKeyDown);
        return () => window.removeEventListener('keydown', onKeyDown);
    }, []);

    // Persistent Tendly-style clip-path active pill + 2px Signal Cut highlight inside the sidebar nav.
    useLayoutEffect(() => {
        const nav = navRef.current;
        if (!nav || navigationPending || isMotionDisabled()) return;

        if (!pillControllerRef.current) {
            pillControllerRef.current = createClipPillController(nav, {
                pillClass: 'gov-sidebar-pill',
                accentClass: 'gov-sidebar-pill-accent',
                axis: 'vertical',
                defaultRadius: 14,
            });
        }
        const controller = pillControllerRef.current;
        nav.__govPillController = controller;
        const activeLink = nav.querySelector('.gov-sidebar-link[aria-current="page"]');
        if (activeLink) {
            nav.dataset.sidebarPillReady = '';
            const handoff = consumeSidebarPillHandoff();
            if (controller.getTarget() === activeLink) {
                // Already travelling toward or settled on this exact persistent link.
            } else if (handoff?.startBox) {
                if (typeof handoff.scrollTop === 'number') {
                    nav.scrollTop = handoff.scrollTop;
                }
                const elapsed = Math.max(0, (performance.now() - handoff.startedAt) / 1000);
                controller.resumeFrom(activeLink, handoff.startBox, elapsed);
            } else if (controller.getTarget()) {
                controller.moveTo(activeLink);
            } else {
                controller.snap(activeLink);
            }
            if (nav.scrollHeight > nav.clientHeight) {
                activeLink.scrollIntoView?.({ block: 'nearest' });
            }
        } else {
            controller.snap(null);
        }
    }, [activeItem?.id, isCollapsed, navigationPending]);

    useEffect(() => {
        const nav = navRef.current;
        if (!nav || typeof ResizeObserver === 'undefined') return undefined;
        let rafId = 0;
        const ro = new ResizeObserver(() => {
            if (rafId) cancelAnimationFrame(rafId);
            rafId = requestAnimationFrame(() => {
                rafId = 0;
                const current = navRef.current?.querySelector('.gov-sidebar-link[aria-current="page"]');
                pillControllerRef.current?.syncOnResize(current);
            });
        });
        ro.observe(nav);
        return () => {
            if (rafId) cancelAnimationFrame(rafId);
            ro.disconnect();
        };
    }, []);

    useLayoutEffect(() => () => {
        if (navRef.current) delete navRef.current.__govPillController;
        pillControllerRef.current?.destroy();
        pillControllerRef.current = null;
    }, []);

    const renderSidebar = (isDesktop) => (
        <aside
            ref={!responsive && isDesktop ? desktopSidebar : undefined}
            aria-label="Government workspace navigation"
            data-collapsed={isCollapsed}
            className={`gov-sidebar flex flex-col justify-between shrink-0 bg-white dark:bg-[#081120] text-slate-800 dark:text-white z-40 relative h-screen ${
                isCollapsed ? 'w-20' : 'w-60'
            } border-r border-slate-200 dark:border-slate-800/80 shadow-xs dark:shadow-xl select-none`}
        >
            <span className="gov-sidebar__panel" aria-hidden="true" />
            {/* Top Brand Header */}
            <div className="flex flex-col min-h-0 flex-1">
                <div className={`gov-sidebar-brand ${isCollapsed ? 'is-collapsed' : ''}`}>
                    <button
                        ref={isDesktop ? collapseBtnRef : undefined}
                        type="button"
                        className="gov-sidebar-collapse"
                        onClick={toggleCollapse}
                        data-tip={isCollapsed ? 'Expand  [' : 'Collapse  ['}
                        title={isCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
                        aria-label={isCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
                        aria-expanded={!isCollapsed}
                    >
                        <Menu size={18} strokeWidth={1.75}/>
                    </button>
                    <Brand
                        {...(!accessPending && { to: navigation.data?.modules?.includes('overview') ? '/gov/overview' : '/gov/my-dashboard' })}
                        className="flex items-center gap-2.5 group overflow-hidden cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#166534] dark:focus-visible:ring-[#4ade80] rounded-lg"
                        title="City Government of Caloocan - City Engineering Department - PULSO"
                    >
                        <img
                            src="/city-engineering-logo.png"
                            alt="City Engineering Department Logo"
                            className="h-9 w-9 aspect-square object-contain drop-shadow-sm rounded-full bg-white border border-slate-200 dark:border-slate-700 shrink-0 group-hover:scale-105 transition-transform duration-200"
                        />
                        {!isCollapsed && (
                            <div className="flex flex-col text-left shrink-0 leading-tight">
                                <span className="font-heading font-black text-[10px] tracking-tight text-slate-900 dark:text-slate-200 uppercase leading-none">
                                    CALOOCAN CITY
                                </span>
                                <span className="font-heading font-black text-xs text-slate-800 dark:text-white tracking-tight leading-tight mt-0.5">
                                    City Engineering Dept
                                </span>
                                <div className="flex items-center gap-1 text-[9px] font-mono-data text-slate-500 dark:text-slate-400 leading-none mt-0.5">
                                    <span>powered by:</span>
                                    <span className="font-heading font-black text-[#ff6b00] uppercase tracking-wider">PULSO</span>
                                </div>
                            </div>
                        )}
                    </Brand>
                </div>

                {/* Nav Groups List */}
                <nav ref={isDesktop ? navRef : undefined} className="gov-sidebar-nav overflow-y-auto overflow-x-hidden flex-1" aria-label="Workspace destinations" aria-busy={navigationPending || undefined}>
                    {navigationPending && Array.from({ length: 7 }, (_, index) => <div className="gov-sidebar-nav-placeholder" aria-hidden="true" key={index}>
                        <span className="gov-placeholder"/>{!isCollapsed && <span className="gov-placeholder"/>}
                    </div>)}
                    {GOVERNMENT_NAV_GROUPS.map((group, groupIdx) => {
                        const visibleItems = group.items.filter(item => permittedItems.includes(item));

                        if (visibleItems.length === 0) return null;

                        return (
                            <div key={group.name} className="gov-sidebar-group">
                                {!isCollapsed ? (
                                    <div className="gov-sidebar-group__label">
                                        {group.name}
                                    </div>
                                ) : (
                                    groupIdx > 0 && <div className="mx-2 my-2 border-t border-slate-100 dark:border-slate-800" aria-hidden="true" />
                                )}
                                <div className="gov-sidebar-group__items">
                                    {visibleItems.map((item) => {
                                        const Icon = item.icon;
                                        const isCurrentActive = item === activeItem;
                                        const sidebarDirection = permittedItems.indexOf(item) < activeIndex ? 'backward' : 'forward';
                                        const navigationState = isCurrentActive ? undefined : { sidebarDirection };

                                        return (
                                            <Link
                                                key={item.id}
                                                to={item.to}
                                                state={navigationState}
                                                title={item.label}
                                                aria-label={item.label}
                                                aria-current={isCurrentActive ? 'page' : undefined}
                                                data-destination={item.id}
                                                data-tip={item.label}
                                                onPointerEnter={() => {
                                                    if (!isDesktop || isCurrentActive) return;
                                                    if (hoverPrefetchTimerRef.current) clearTimeout(hoverPrefetchTimerRef.current);
                                                    hoverPrefetchTimerRef.current = window.setTimeout(() => {
                                                        prefetchGovDestination(item.to);
                                                    }, 65);
                                                }}
                                                onPointerLeave={() => {
                                                    if (hoverPrefetchTimerRef.current) {
                                                        clearTimeout(hoverPrefetchTimerRef.current);
                                                        hoverPrefetchTimerRef.current = 0;
                                                    }
                                                }}
                                                onFocus={() => {
                                                    if (isDesktop && !isCurrentActive) {
                                                        prefetchGovDestination(item.to);
                                                    }
                                                }}
                                                onPointerDown={() => {
                                                    if (!isCurrentActive) {
                                                        if (hoverPrefetchTimerRef.current) {
                                                            clearTimeout(hoverPrefetchTimerRef.current);
                                                            hoverPrefetchTimerRef.current = 0;
                                                        }
                                                        prefetchGovDestination(item.to);
                                                    }
                                                }}
                                                onClick={event => {
                                                    if (event.defaultPrevented || event.button !== 0 || event.metaKey
                                                        || event.ctrlKey || event.shiftKey || event.altKey) return;
                                                    setMobileOpen(false);
                                                    if (typeof onTabChange === 'function') {
                                                        onTabChange(item.id);
                                                    }
                                                    transitionGovernmentNavigation(event, item, navigate, navigationState);
                                                }}
                                                className="gov-sidebar-link"
                                            >
                                                {isCurrentActive && <span className="gov-sidebar-link__highlight" aria-hidden="true"/>}
                                                <Icon size={18} aria-hidden="true"/>
                                                {!isCollapsed && <span className="gov-sidebar-link__label">{item.label}</span>}
                                            </Link>
                                        );
                                    })}
                                </div>
                            </div>
                        );
                    })}
                </nav>
                {navigation.error && <p className="px-5 py-2 text-xs" role="alert">Navigation unavailable. <button className="underline" onClick={navigation.reload}>Try again</button></p>}
                {!isCollapsed && decoration}
            </div>

            {footer && <div className="gov-sidebar-account">{footer}</div>}
        </aside>
    );
    if (!responsive) return renderSidebar(true);
    return <>
        <button ref={mobileTrigger} type="button" className="gov-sidebar-mobile-trigger" onClick={() => setMobileOpen(true)} aria-label="Open government navigation"><Menu size={20} /></button>
        <div ref={desktopSidebar} className="gov-sidebar-desktop">{renderSidebar(true)}</div>
        <dialog ref={mobileDialog} className="gov-sidebar-mobile-dialog" aria-label="Government navigation" onClose={() => { setMobileOpen(false); mobileTrigger.current?.focus(); }} onClick={e => { if (e.target === e.currentTarget) setMobileOpen(false); }}>
            <button className="gov-sidebar-mobile-close" onClick={() => setMobileOpen(false)}><X size={18} /> Close navigation</button>{renderSidebar(false)}
        </dialog>
    </>;
}
