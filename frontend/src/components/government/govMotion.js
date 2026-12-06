import gsap from 'gsap';
import { Flip } from 'gsap/Flip';

gsap.registerPlugin(Flip);

const REDUCED_QUERY = '(prefers-reduced-motion: reduce), (forced-colors: active)';
const FINE_POINTER_QUERY = '(hover: hover) and (pointer: fine)';
const DESKTOP_QUERY = '(min-width: 1024px)';

let motionReady = false;
let shellAnimated = false;
let sidebarPillHandoff = null;

export function setSidebarPillHandoff(handoff) {
    sidebarPillHandoff = handoff ? { ...handoff, at: performance.now() } : null;
}

export function consumeSidebarPillHandoff() {
    const current = sidebarPillHandoff;
    sidebarPillHandoff = null;
    if (!current || performance.now() - current.at > 900) return null;
    return current;
}

export function isMotionDisabled() {
    return typeof window === 'undefined' || window.matchMedia(REDUCED_QUERY).matches;
}

export function dur(seconds) {
    return isMotionDisabled() ? 0 : seconds;
}

export function hasFinePointer() {
    return typeof window !== 'undefined' && window.matchMedia(FINE_POINTER_QUERY).matches;
}

export function isDesktopViewport() {
    return typeof window !== 'undefined' && window.matchMedia(DESKTOP_QUERY).matches;
}

export function isMotionReady() {
    return motionReady;
}

export function setMotionReady(ready) {
    motionReady = Boolean(ready);
}

/**
 * Measures an element's top/bottom/left/right relative to its scroll container's
 * top-left content edge (independent of container scrollHeight/clientHeight so
 * coordinates stay exact even when adjacent routes have different sidebar heights).
 */
export function measureContentBox(container, target, defaultRadius = 11) {
    const containerRect = container.getBoundingClientRect();
    const targetRect = target.getBoundingClientRect();
    const contentTop = containerRect.top + container.clientTop - container.scrollTop;
    const contentLeft = containerRect.left + container.clientLeft - container.scrollLeft;
    const top = targetRect.top - contentTop;
    const bottom = targetRect.bottom - contentTop;
    const left = targetRect.left - contentLeft;
    const right = targetRect.right - contentLeft;
    const computed = getComputedStyle(target);
    const parsedRadius = parseFloat(computed.borderTopLeftRadius);
    const radius = Number.isFinite(parsedRadius) && parsedRadius > 0 ? parsedRadius : defaultRadius;
    return { top, bottom, left, right, radius };
}

/**
 * Tendly Ro() port: unified clip-path: inset(t r b l round Rpx) active pill controller.
 * Stores and tweens top-left-relative { top, bottom, left, right } coordinates,
 * converting against current container dimensions on every tick, and supports
 * mathematically continuous mid-flight resume across route remounts.
 */
export function createClipPillController(container, {
    pillClass = 'gov-clip-pill',
    accentClass = null,
    axis = 'horizontal',
    defaultRadius = 11,
} = {}) {
    if (!container) return null;

    let pill = container.querySelector(`:scope > .${pillClass}`);
    if (!pill) {
        pill = document.createElement('span');
        pill.className = pillClass;
        pill.setAttribute('aria-hidden', 'true');
        container.prepend(pill);
    }

    let accent = null;
    if (accentClass) {
        accent = container.querySelector(`:scope > .${accentClass}`);
        if (!accent) {
            accent = document.createElement('span');
            accent.className = accentClass;
            accent.setAttribute('aria-hidden', 'true');
            pill.after(accent);
        }
    }

    const state = { top: 0, bottom: 0, left: 0, right: 0, radius: defaultRadius };
    let currentTarget = null;
    let targetBox = null;
    let activeTweens = [];
    let cachedW = 0;
    let cachedH = 0;
    let clipScheduled = false;
    let destroyed = false;

    function killTweens() {
        for (const tween of activeTweens) tween.kill();
        activeTweens = [];
    }

    function isTweening() {
        return activeTweens.some(tween => tween.isActive());
    }

    function syncContainerSize() {
        if (destroyed) return;
        const nextW = axis === 'horizontal'
            ? container.clientWidth
            : Math.max(container.scrollWidth, container.clientWidth);
        const nextH = axis === 'horizontal'
            ? container.clientHeight
            : Math.max(container.scrollHeight, container.clientHeight);
        if (nextW !== cachedW || nextH !== cachedH) {
            cachedW = nextW;
            cachedH = nextH;
            pill.style.width = `${cachedW}px`;
            pill.style.height = `${cachedH}px`;
            if (accent) {
                accent.style.width = `${cachedW}px`;
                accent.style.height = `${cachedH}px`;
            }
        }
    }

    function applyClipNow() {
        clipScheduled = false;
        if (destroyed) return;
        if (!cachedW || !cachedH) syncContainerSize();
        const totalW = cachedW;
        const totalH = cachedH;
        const t = Math.max(0, state.top);
        const l = Math.max(0, state.left);
        const r = Math.max(0, totalW - state.right);
        const b = Math.max(0, totalH - state.bottom);
        pill.style.clipPath = `inset(${t.toFixed(2)}px ${r.toFixed(2)}px ${b.toFixed(2)}px ${l.toFixed(2)}px round ${state.radius}px)`;

        if (accent) {
            const at = Math.max(0, state.top + 10);
            const ab = Math.max(0, totalH - Math.max(at + 2, state.bottom - 10));
            const al = Math.max(0, state.left + 4);
            const ar = Math.max(0, totalW - (al + 2));
            accent.style.clipPath = `inset(${at.toFixed(2)}px ${ar.toFixed(2)}px ${ab.toFixed(2)}px ${al.toFixed(2)}px round 2px)`;
        }
    }

    function scheduleClip() {
        if (clipScheduled || destroyed) return;
        clipScheduled = true;
        queueMicrotask(applyClipNow);
    }

    function snap(target) {
        if (!target || !container.contains(target)) {
            pill.style.opacity = '0';
            if (accent) accent.style.opacity = '0';
            currentTarget = null;
            targetBox = null;
            return;
        }
        killTweens();
        syncContainerSize();
        const box = measureContentBox(container, target, defaultRadius);
        state.top = box.top;
        state.bottom = box.bottom;
        state.left = box.left;
        state.right = box.right;
        state.radius = box.radius;
        targetBox = { ...box };
        pill.style.opacity = '1';
        if (accent) accent.style.opacity = '1';
        applyClipNow();
        currentTarget = target;
    }

    function startEdgeTweens(endBox, seekSeconds = 0) {
        killTweens();
        syncContainerSize();
        pill.style.opacity = '1';
        if (accent) accent.style.opacity = '1';
        state.radius = endBox.radius;
        targetBox = { ...endBox };

        const isVertical = axis === 'vertical'
            || (axis === 'auto' && Math.abs(endBox.top - state.top) > Math.abs(endBox.left - state.left));
        const movingForward = isVertical ? endBox.top >= state.top : endBox.left >= state.left;

        const leadDuration = dur(0.36);
        const trailDuration = dur(0.55);
        const crossDuration = dur(0.45);

        if (isVertical) {
            const leadProp = movingForward ? 'bottom' : 'top';
            const trailProp = movingForward ? 'top' : 'bottom';
            activeTweens.push(
                gsap.to(state, { [leadProp]: endBox[leadProp], duration: leadDuration, ease: 'power3.out', onUpdate: scheduleClip }),
                gsap.to(state, { [trailProp]: endBox[trailProp], duration: trailDuration, ease: 'power3.inOut', onUpdate: scheduleClip }),
                gsap.to(state, { left: endBox.left, right: endBox.right, duration: crossDuration, ease: 'power3.inOut', onUpdate: scheduleClip }),
            );
        } else {
            const leadProp = movingForward ? 'right' : 'left';
            const trailProp = movingForward ? 'left' : 'right';
            activeTweens.push(
                gsap.to(state, { [leadProp]: endBox[leadProp], duration: leadDuration, ease: 'power3.out', onUpdate: scheduleClip }),
                gsap.to(state, { [trailProp]: endBox[trailProp], duration: trailDuration, ease: 'power3.inOut', onUpdate: scheduleClip }),
                gsap.to(state, { top: endBox.top, bottom: endBox.bottom, duration: crossDuration, ease: 'power3.inOut', onUpdate: scheduleClip }),
            );
        }

        if (seekSeconds > 0) {
            for (const tween of activeTweens) {
                tween.time(Math.min(seekSeconds, tween.duration()));
            }
        }
        applyClipNow();
    }

    function moveTo(target, { immediate = false } = {}) {
        if (!target || !container.contains(target)) {
            pill.style.opacity = '0';
            if (accent) accent.style.opacity = '0';
            currentTarget = null;
            targetBox = null;
            return null;
        }
        if (immediate || !currentTarget || isMotionDisabled()) {
            snap(target);
            return null;
        }

        const endBox = measureContentBox(container, target, defaultRadius);
        startEdgeTweens(endBox, 0);
        currentTarget = target;
        return activeTweens;
    }

    /**
     * Continues an in-flight Tendly 3-edge stretch from the exact elapsed time
     * across a React route remount with zero velocity hitch or height jump.
     */
    function resumeFrom(target, startBox, elapsedSeconds = 0) {
        if (!target || !container.contains(target)) {
            pill.style.opacity = '0';
            if (accent) accent.style.opacity = '0';
            currentTarget = null;
            targetBox = null;
            return null;
        }
        if (!startBox || isMotionDisabled() || elapsedSeconds >= 0.55) {
            snap(target);
            return null;
        }

        state.top = startBox.top;
        state.bottom = startBox.bottom;
        state.left = startBox.left;
        state.right = startBox.right;
        state.radius = startBox.radius ?? defaultRadius;

        const endBox = measureContentBox(container, target, defaultRadius);
        startEdgeTweens(endBox, Math.max(0, elapsedSeconds));
        currentTarget = target;
        return activeTweens;
    }

    /**
     * Tendly Ro() ResizeObserver guard: never kill an active pill tween when
     * the container reports the exact same target geometry (e.g. initial observe).
     */
    function syncOnResize(target) {
        if (!target || !container.contains(target)) {
            snap(null);
            return;
        }
        syncContainerSize();
        const nextBox = measureContentBox(container, target, defaultRadius);
        if (
            isTweening()
            && targetBox
            && Math.abs(targetBox.top - nextBox.top) < 1
            && Math.abs(targetBox.bottom - nextBox.bottom) < 1
            && Math.abs(targetBox.left - nextBox.left) < 1
            && Math.abs(targetBox.right - nextBox.right) < 1
        ) {
            return;
        }
        snap(target);
    }

    function destroy() {
        destroyed = true;
        clipScheduled = false;
        killTweens();
        pill.remove();
        accent?.remove();
    }

    return { pill, accent, snap, moveTo, resumeFrom, syncOnResize, isTweening, destroy, getTarget: () => currentTarget };
}

/**
 * Blooms the arriving link's Signal Cut highlight bar as the pill settles.
 */
export function animateHighlightArrival(linkEl, delay = 0.2) {
    if (!linkEl || isMotionDisabled()) return null;
    const el = linkEl.querySelector('.gov-sidebar-link__highlight');
    if (!el) return null;
    gsap.killTweensOf(el);
    return gsap.fromTo(
        el,
        { opacity: 0, scaleY: 0.35 },
        {
            opacity: 1,
            scaleY: 1,
            duration: dur(0.28),
            delay: dur(delay),
            ease: 'power3.out',
            clearProps: 'transform,opacity',
        },
    );
}

function escapeHtml(str) {
    return str.replace(/[&<>"']/g, ch => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    })[ch]);
}

/**
 * Tendly yo() + bo() port: splits heading text into masked word/character spans
 * (.gov-split-word > .gov-split-ch) with aria-label on the heading itself,
 * then animates yPercent: 115, rotation: 6 -> 0 (0.85s power4.out, stagger 0.022s).
 */
export function animateSplitHeading(heading, delay = 0) {
    if (!heading || isMotionDisabled()) return null;
    const rawText = (heading.dataset.text ?? heading.textContent ?? '').trim();
    if (!rawText) return null;

    if (rawText.length > 48) {
        delete heading.dataset.split;
        gsap.killTweensOf(heading);
        return gsap.fromTo(
            heading,
            { opacity: 0, y: 10 },
            {
                opacity: 1,
                y: 0,
                duration: dur(0.45),
                ease: 'power3.out',
                delay: dur(delay),
                force3D: true,
                clearProps: 'transform,opacity',
            },
        );
    }

    if (heading.dataset.split !== rawText) {
        heading.setAttribute('aria-label', rawText);
        heading.innerHTML = rawText
            .split(/\s+/)
            .map(word => `<span class="gov-split-word" aria-hidden="true">${Array.from(word).map(ch => `<span class="gov-split-ch">${escapeHtml(ch)}</span>`).join('')}</span>`)
            .join(' ');
        heading.dataset.split = rawText;
    }

    const chars = heading.querySelectorAll('.gov-split-ch');
    if (!chars.length) return null;

    gsap.killTweensOf(chars);
    return gsap.fromTo(
        chars,
        { yPercent: 115, rotation: 6 },
        {
            yPercent: 0,
            rotation: 0,
            duration: dur(0.68),
            ease: 'power4.out',
            stagger: dur(0.018),
            delay: dur(delay),
            force3D: true,
            clearProps: 'transform',
        },
    );
}

/**
 * Tendly xo() port (perf-gated): viewport-filters and caps cards (<= 8) to prevent
 * off-screen layer thrashing on long pages (y: 14 -> 0, 0.55s expo.out).
 */
export function animateCardsCascade(cards, { y = 14, stagger = 0.035, delay = 0 } = {}) {
    const tl = gsap.timeline({ delay: dur(delay) });
    if (!cards.length || isMotionDisabled()) return tl;
    const mobile = !isDesktopViewport();
    const vh = window.innerHeight;
    const visibleCards = cards
        .filter(card => {
            const rect = card.getBoundingClientRect();
            return rect.top < vh + 60 && rect.bottom > -40;
        })
        .slice(0, 8);
    if (!visibleCards.length) return tl;

    const startY = mobile ? Math.min(y, 12) : Math.min(y, 14);
    const step = mobile ? Math.min(stagger, 0.03) : Math.min(stagger, 0.035);
    gsap.killTweensOf(visibleCards);
    tl.fromTo(
        visibleCards,
        { opacity: 0, y: startY },
        {
            opacity: 1,
            y: 0,
            duration: dur(mobile ? 0.45 : 0.55),
            ease: 'expo.out',
            stagger: dur(step),
            force3D: true,
            overwrite: true,
            clearProps: 'transform,opacity',
        },
        0,
    );

    return tl;
}

/**
 * Tendly wo() port: list & table row stagger (y: 10 -> 0, 0.38s power3.out, stagger 0.02s).
 */
export function animateListReveal(items, { x = 0, y = 10, stagger = 0.02, delay = 0, duration = 0.38 } = {}) {
    if (!items.length || isMotionDisabled()) return gsap.timeline();
    gsap.killTweensOf(items);
    return gsap.fromTo(
        items,
        { opacity: 0, x, y },
        {
            opacity: 1,
            x: 0,
            y: 0,
            duration: dur(duration),
            ease: 'power3.out',
            stagger: dur(stagger),
            delay: dur(delay),
            force3D: true,
            overwrite: true,
            clearProps: 'transform,opacity',
        },
    );
}

/**
 * Tendly Od() port: initial shell mount choreography (runs once per session).
 */
export function animateShellMount(workspace) {
    if (!workspace || shellAnimated || isMotionDisabled()) {
        shellAnimated = true;
        setMotionReady(true);
        return null;
    }
    shellAnimated = true;
    setMotionReady(false);

    const tl = gsap.timeline({
        onComplete: () => {
            setMotionReady(true);
        },
    });

    if (isDesktopViewport()) {
        const sidebar = workspace.querySelector(':is(.gov-persistent-shell__nav, .gov-core-workspace__nav) .gov-sidebar');
        if (sidebar) {
            tl.fromTo(
                sidebar,
                { x: -40, opacity: 0 },
                { x: 0, opacity: 1, duration: dur(0.8), ease: 'expo.out', force3D: true, clearProps: 'transform,opacity' },
                0,
            );
            const sidebarItems = sidebar.querySelectorAll(
                '.gov-sidebar-brand, .gov-sidebar-collapse, .gov-sidebar-group__label, .gov-sidebar-link, .gov-sidebar-account',
            );
            if (sidebarItems.length) {
                tl.fromTo(
                    sidebarItems,
                    { x: -12, opacity: 0 },
                    { x: 0, opacity: 1, duration: dur(0.5), ease: 'power3.out', stagger: dur(0.025), force3D: true, clearProps: 'transform,opacity' },
                    dur(0.12),
                );
            }
            const pill = sidebar.querySelector('.gov-sidebar-pill');
            if (pill) {
                tl.fromTo(
                    pill,
                    { scale: 0.6 },
                    { scale: 1, duration: dur(0.6), ease: 'back.out(2)', clearProps: 'scale' },
                    dur(0.4),
                );
            }
        }
    }

    const headerItems = workspace.querySelectorAll('.gov-page-header > *');
    if (headerItems.length) {
        tl.fromTo(
            headerItems,
            { y: -10, opacity: 0 },
            { y: 0, opacity: 1, duration: dur(0.5), ease: 'power3.out', stagger: dur(0.03), force3D: true, clearProps: 'transform,opacity' },
            dur(0.18),
        );
    }

    return tl;
}

const CARD_SELECTOR = [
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

const animatedArrivalNodes = new WeakSet();
let activeEnterTl = null;
let activeArrivalCleanup = null;

/**
 * Cleanly stops any in-flight page entrance timeline or arrival observer
 * without snapping opacity/transform so an interrupting exit takes over smoothly.
 */
export function killActivePageMotion() {
    activeArrivalCleanup?.();
    activeArrivalCleanup = null;
    activeEnterTl?.kill();
    activeEnterTl = null;
}

/**
 * Tendly yu() enter port:
 * - Desktop pane glides x: dir * 30 -> 0 (0.75s expo.out, no container opacity wipe)
 * - Page <h1> + welcome <h2> run bo() character-by-character tilt-rise
 * - Subtitle/breadcrumb/toolbars/tabs stagger y: 8 -> 0 (0.45s power3.out)
 * - Cards + inner children run xo() cascade
 * - Table rows run wo() stagger
 */
export function animatePageEnter(workspace, direction) {
    if (!workspace || isMotionDisabled()) {
        setMotionReady(true);
        return null;
    }

    activeEnterTl?.kill();
    setMotionReady(false);
    const desktop = isDesktopViewport();
    const dir = direction === 'backward' ? -1 : 1;
    const pane = workspace.querySelector(
        '.gov-page-content, .gov-reports-queue-layout, .gov-position-workspace .gov-workspace > main, .field-app',
    );

    const tl = gsap.timeline({
        onComplete: () => {
            if (activeEnterTl === tl) activeEnterTl = null;
            setMotionReady(true);
        },
    });
    activeEnterTl = tl;

    if (pane) {
        gsap.killTweensOf(pane);
        if (desktop && direction) {
            tl.fromTo(
                pane,
                { x: dir * 30 },
                { x: 0, duration: dur(0.75), ease: 'expo.out', force3D: true, overwrite: true, clearProps: 'transform' },
                0,
            );
        } else if (!desktop) {
            tl.fromTo(
                pane,
                { opacity: 0, y: 10 },
                { opacity: 1, y: 0, duration: dur(0.4), ease: 'power3.out', force3D: true, overwrite: true, clearProps: 'transform,opacity' },
                0,
            );
        }
    }

    const heading = workspace.querySelector('.gov-page-heading h1');
    if (heading) {
        animateSplitHeading(heading, 0);
    }

    const welcomeHeading = workspace.querySelector('.gov-overview-welcome__copy h2');
    if (welcomeHeading) {
        animateSplitHeading(welcomeHeading, 0.08);
    }

    const subText = workspace.querySelectorAll('.gov-page-heading p, .gov-page-subtitle, .gov-breadcrumb');
    if (subText.length) {
        gsap.killTweensOf(subText);
        tl.fromTo(
            subText,
            { opacity: 0, y: 6 },
            { opacity: 1, y: 0, duration: dur(0.45), ease: 'power3.out', stagger: 0.04, force3D: true, overwrite: true, clearProps: 'transform,opacity' },
            0.05,
        );
    }

    const toolbars = workspace.querySelectorAll('.gov-page-actions, .gov-view-tabs, .gov-summary-line');
    if (toolbars.length) {
        gsap.killTweensOf(toolbars);
        tl.fromTo(
            toolbars,
            { opacity: 0, y: 8 },
            { opacity: 1, y: 0, duration: dur(0.45), ease: 'power3.out', stagger: 0.04, force3D: true, overwrite: true, clearProps: 'transform,opacity' },
            0.06,
        );
    }

    const cards = Array.from(workspace.querySelectorAll(CARD_SELECTOR)).filter(el => el.offsetParent !== null);
    if (cards.length) {
        cards.forEach(c => animatedArrivalNodes.add(c));
        tl.add(animateCardsCascade(cards, { y: 14, stagger: 0.035 }), 0.02);
    }

    const rows = Array.from(workspace.querySelectorAll('.gov-record-table tbody tr')).slice(0, 6);
    if (rows.length) {
        rows.forEach(r => animatedArrivalNodes.add(r));
        tl.add(animateListReveal(rows, { y: 10, stagger: 0.02, duration: 0.38 }), 0.12);
    }

    return tl;
}

/**
 * One-shot watcher for async data-loaded cards, welcome headings, and table rows arriving
 * after route mount ONLY when the route started in a loading/empty state. Disconnects
 * immediately after the first content flush so live charts, tooltips, and interactions stay 0-overhead.
 */
export function observeContentArrival(workspace) {
    activeArrivalCleanup?.();
    activeArrivalCleanup = null;

    if (!workspace || isMotionDisabled() || typeof MutationObserver === 'undefined') return () => {};

    const pane = workspace.querySelector(
        '.gov-page-content, .gov-reports-queue-layout, .gov-position-workspace .gov-workspace > main, .field-app',
    ) || workspace;

    const startedInLoadingOrEmpty = Boolean(pane.querySelector('.gov-state, .gov-bi-skeleton, [aria-busy="true"]'))
        || workspace.querySelectorAll(CARD_SELECTOR).length === 0;
    if (!startedInLoadingOrEmpty) return () => {};

    const startedAt = performance.now();
    const MAX_WINDOW_MS = 1500;
    let rafId = 0;
    const pendingCards = new Set();
    const pendingRows = new Set();
    const pendingHeadings = new Set();

    const cleanup = () => {
        if (activeArrivalCleanup === cleanup) activeArrivalCleanup = null;
        clearTimeout(timeoutId);
        observer.disconnect();
        if (rafId) {
            cancelAnimationFrame(rafId);
            rafId = 0;
        }
        pendingCards.clear();
        pendingRows.clear();
        pendingHeadings.clear();
    };

    function flush() {
        rafId = 0;
        let didFlushContent = false;
        if (pendingHeadings.size) {
            for (const h of pendingHeadings) {
                if (h.isConnected) animateSplitHeading(h, 0.04);
            }
            pendingHeadings.clear();
        }
        if (pendingCards.size) {
            const list = Array.from(pendingCards).filter(el => el.isConnected && el.offsetParent !== null);
            pendingCards.clear();
            if (list.length) {
                animateCardsCascade(list, { y: 14, stagger: 0.035 });
                didFlushContent = true;
            }
        }
        if (pendingRows.size) {
            const list = Array.from(pendingRows).filter(el => el.isConnected).slice(0, 6);
            pendingRows.clear();
            if (list.length) {
                animateListReveal(list, { y: 10, stagger: 0.02, duration: 0.38 });
                didFlushContent = true;
            }
        }
        if (didFlushContent) {
            cleanup();
        }
    }

    const observer = new MutationObserver(mutations => {
        if (performance.now() - startedAt > MAX_WINDOW_MS) {
            cleanup();
            return;
        }
        for (const mutation of mutations) {
            if (mutation.target instanceof SVGElement || mutation.target?.closest?.('svg')) continue;
            for (const node of mutation.addedNodes) {
                if (!(node instanceof HTMLElement)) continue;
                if (node.matches('.gov-overview-welcome__copy h2')) pendingHeadings.add(node);
                node.querySelectorAll?.('.gov-overview-welcome__copy h2').forEach(h => pendingHeadings.add(h));

                if (pendingCards.size < 6 && node.matches(CARD_SELECTOR) && !animatedArrivalNodes.has(node)) {
                    animatedArrivalNodes.add(node);
                    pendingCards.add(node);
                }
                if (pendingCards.size < 6) {
                    const matched = node.querySelectorAll?.(CARD_SELECTOR);
                    if (matched) {
                        for (const el of matched) {
                            if (pendingCards.size >= 6) break;
                            if (!animatedArrivalNodes.has(el)) {
                                animatedArrivalNodes.add(el);
                                pendingCards.add(el);
                            }
                        }
                    }
                }
                if (pendingRows.size < 6 && node.matches('.gov-record-table tbody tr') && !animatedArrivalNodes.has(node)) {
                    animatedArrivalNodes.add(node);
                    pendingRows.add(node);
                }
                if (pendingRows.size < 6) {
                    const matchedRows = node.querySelectorAll?.('.gov-record-table tbody tr');
                    if (matchedRows) {
                        for (const el of matchedRows) {
                            if (pendingRows.size >= 6) break;
                            if (!animatedArrivalNodes.has(el)) {
                                animatedArrivalNodes.add(el);
                                pendingRows.add(el);
                            }
                        }
                    }
                }
            }
        }
        if ((pendingCards.size || pendingRows.size || pendingHeadings.size) && !rafId) {
            rafId = requestAnimationFrame(flush);
        }
    });

    const timeoutId = setTimeout(cleanup, MAX_WINDOW_MS);
    observer.observe(pane, { childList: true, subtree: true });
    activeArrivalCleanup = cleanup;
    return cleanup;
}

/**
 * Tendly jo() port: icon pop on click (scale: 0.7 -> 1, 0.55s back.out(3)).
 */
export function popIcon(target) {
    if (!target || isMotionDisabled()) return null;
    const icon = target.matches('svg') ? target : target.querySelector('svg') || target;
    gsap.killTweensOf(icon);
    return gsap.fromTo(
        icon,
        { scale: 0.7 },
        { scale: 1, duration: dur(0.55), ease: 'back.out(3)', clearProps: 'transform' },
    );
}

/**
 * Tendly notification bell rock + badge pop.
 */
export function animateBellAlert(bellSvg, badgeEl) {
    if (isMotionDisabled()) return;
    if (bellSvg) {
        gsap.killTweensOf(bellSvg);
        gsap.to(bellSvg, {
            keyframes: { rotation: [0, 16, -14, 10, -6, 0] },
            duration: dur(0.8),
            ease: 'power2.out',
            transformOrigin: '50% 10%',
            clearProps: 'transform',
        });
    }
    if (badgeEl) {
        gsap.killTweensOf(badgeEl);
        gsap.fromTo(
            badgeEl,
            { scale: 0.4 },
            { scale: 1, duration: dur(0.6), ease: 'back.out(3)', clearProps: 'transform' },
        );
    }
}

/**
 * Slide/fade reveal for detail dockets, popovers, and search result panels.
 */
export function animatePanelReveal(panel, { fromX = 20, fromY = 0, duration = 0.52, staggerSelector = null, maxStagger = 8 } = {}) {
    if (!panel || isMotionDisabled()) return null;
    gsap.killTweensOf(panel);
    const tl = gsap.timeline();
    tl.fromTo(
        panel,
        { opacity: 0, x: fromX, y: fromY },
        { opacity: 1, x: 0, y: 0, duration: dur(duration), ease: 'expo.out', force3D: true, clearProps: 'transform,opacity' },
        0,
    );
    if (staggerSelector) {
        const items = Array.from(panel.querySelectorAll(staggerSelector)).slice(0, maxStagger);
        if (items.length) {
            gsap.killTweensOf(items);
            tl.fromTo(
                items,
                { opacity: 0, y: 8 },
                { opacity: 1, y: 0, duration: dur(0.45), ease: 'power3.out', stagger: 0.035, force3D: true, clearProps: 'transform,opacity' },
                0.08,
            );
        }
    }
    return tl;
}

/**
 * Anchor a dialog's transform-origin to the trigger element that opened it.
 */
export function animateDialogFromTrigger(dialog, trigger) {
    if (!dialog || isMotionDisabled()) return null;
    let origin = '50% 50%';
    if (trigger?.getBoundingClientRect) {
        const tRect = trigger.getBoundingClientRect();
        const dRect = dialog.getBoundingClientRect();
        if (dRect.width && dRect.height) {
            const ox = Math.max(0, Math.min(dRect.width, tRect.left + tRect.width / 2 - dRect.left));
            const oy = Math.max(0, Math.min(dRect.height, tRect.top + tRect.height / 2 - dRect.top));
            origin = `${ox.toFixed(0)}px ${oy.toFixed(0)}px`;
        }
    }
    gsap.killTweensOf(dialog);
    return gsap.fromTo(
        dialog,
        { opacity: 0, scale: 0.94, y: 14, transformOrigin: origin },
        { opacity: 1, scale: 1, y: 0, duration: dur(0.55), ease: 'expo.out', force3D: true, clearProps: 'transform,opacity' },
    );
}

/**
 * Draw SVG trend lines via strokeDashoffset and fade in area fills.
 */
export function animateSvgTrend(groupEl) {
    if (!groupEl || isMotionDisabled()) return null;
    const lines = groupEl.querySelectorAll('.gov-bi-line');
    const areas = groupEl.querySelectorAll('.gov-bi-area');
    const tl = gsap.timeline();

    lines.forEach((path, index) => {
        if (typeof path.getTotalLength !== 'function') return;
        const length = path.getTotalLength();
        if (!Number.isFinite(length) || length <= 0) return;
        gsap.killTweensOf(path);
        tl.fromTo(
            path,
            { strokeDasharray: length, strokeDashoffset: length },
            {
                strokeDashoffset: 0,
                duration: dur(1.2),
                ease: 'power2.inOut',
                clearProps: 'strokeDasharray,strokeDashoffset',
            },
            index * 0.12,
        );
    });

    if (areas.length) {
        gsap.killTweensOf(areas);
        tl.fromTo(
            areas,
            { opacity: 0 },
            { opacity: 1, duration: dur(0.9), ease: 'power2.out', clearProps: 'opacity' },
            0.3,
        );
    }

    return tl;
}

/**
 * Horizontal shake for invalid form/action feedback.
 */
export function animateShake(el) {
    if (!el || isMotionDisabled()) return null;
    gsap.killTweensOf(el);
    return gsap.to(el, {
        keyframes: { x: [0, -8, 7, -5, 3, 0] },
        duration: dur(0.42),
        ease: 'power2.out',
        clearProps: 'transform',
    });
}

const MAGNETIC_SELECTOR = '.gov-button.is-primary, .gov-overview-refresh, .gov-sidebar-collapse, [data-magnetic]';
const LIFT_SELECTOR = '.gov-bi-kpi:not(.gov-bi-skeleton), .gov-overview-tile, [data-lift]';
const POP_SELECTOR = '.pulso-theme-cycle, .pulso-theme-options button, .gov-overview-refresh, .gov-notifications summary, .gov-view-tabs button, .gov-bi-period button';

/**
 * Tendly No() + Fo() + jo() delegated workspace micro-interactions.
 */
export function attachWorkspaceInteractions(workspace) {
    if (!workspace) return () => {};

    const finePointer = hasFinePointer();
    const magneticMap = new WeakMap();
    let activeMagnetic = null;
    let activeMagneticRect = null;
    let activeLift = null;

    function getQuickTo(el) {
        let pair = magneticMap.get(el);
        if (!pair) {
            pair = {
                x: gsap.quickTo(el, 'x', { duration: 0.5, ease: 'power3.out' }),
                y: gsap.quickTo(el, 'y', { duration: 0.5, ease: 'power3.out' }),
            };
            magneticMap.set(el, pair);
        }
        return pair;
    }

    function onMagneticMove(event) {
        if (!finePointer || !activeMagnetic || isMotionDisabled()) return;
        const rect = activeMagneticRect || activeMagnetic.getBoundingClientRect();
        activeMagneticRect = rect;
        const dx = (event.clientX - (rect.left + rect.width / 2)) * 0.2;
        const dy = (event.clientY - (rect.top + rect.height / 2)) * 0.28;
        const qt = getQuickTo(activeMagnetic);
        qt.x(dx);
        qt.y(dy);
    }

    function detachMagnetic() {
        if (!activeMagnetic) return;
        activeMagnetic.removeEventListener('pointermove', onMagneticMove);
        const pair = magneticMap.get(activeMagnetic);
        if (pair) {
            pair.x(0);
            pair.y(0);
        }
        activeMagnetic = null;
        activeMagneticRect = null;
    }

    function resetLift(el) {
        if (!el) return;
        gsap.to(el, { y: 0, duration: dur(0.4), ease: 'power3.out', clearProps: 'transform', overwrite: 'auto' });
    }

    function onPointerOver(event) {
        if (!finePointer || isMotionDisabled()) return;

        const magTarget = event.target?.closest?.(MAGNETIC_SELECTOR);
        if (magTarget && magTarget !== activeMagnetic && !magTarget.disabled && magTarget.getAttribute('aria-disabled') !== 'true') {
            detachMagnetic();
            activeMagnetic = magTarget;
            activeMagneticRect = magTarget.getBoundingClientRect();
            magTarget.addEventListener('pointermove', onMagneticMove, { passive: true });
        }

        if (!isMotionReady()) return;
        const liftTarget = event.target?.closest?.(LIFT_SELECTOR);
        if (liftTarget && liftTarget !== activeLift) {
            if (activeLift) resetLift(activeLift);
            activeLift = liftTarget;
            gsap.to(activeLift, { y: -4, duration: dur(0.35), ease: 'power3.out', overwrite: 'auto' });
        }
    }

    function onPointerOut(event) {
        const next = event.relatedTarget;
        if (activeMagnetic && (!next || !activeMagnetic.contains(next))) {
            detachMagnetic();
        }
        if (activeLift && (!next || !activeLift.contains(next))) {
            resetLift(activeLift);
            activeLift = null;
        }
    }

    function onScrollInvalidate() {
        activeMagneticRect = null;
    }

    function onClick(event) {
        if (isMotionDisabled()) return;
        const popTarget = event.target?.closest?.(POP_SELECTOR);
        if (popTarget && !popTarget.disabled) {
            popIcon(popTarget);
        }
    }

    workspace.addEventListener('pointerover', onPointerOver, { passive: true });
    workspace.addEventListener('pointerout', onPointerOut, { passive: true });
    workspace.addEventListener('scroll', onScrollInvalidate, { passive: true, capture: true });
    workspace.addEventListener('click', onClick, { passive: true });

    return () => {
        detachMagnetic();
        if (activeLift) {
            resetLift(activeLift);
            activeLift = null;
        }
        workspace.removeEventListener('pointerover', onPointerOver);
        workspace.removeEventListener('pointerout', onPointerOut);
        workspace.removeEventListener('scroll', onScrollInvalidate, true);
        workspace.removeEventListener('click', onClick);
    };
}

export { gsap, Flip };
