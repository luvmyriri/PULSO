import { useEffect, useLayoutEffect, useRef } from 'react';
import { createClipPillController, isMotionDisabled } from './govMotion';

/**
 * Tendly-style 3-edge asynchronous clip-path pill transition for horizontal tabs
 * and segmented controls (.gov-view-tabs, .gov-bi-period, etc.).
 */
export function useTabIndicatorMotion(groupRef, value, selector, layoutKey = '') {
    const controllerRef = useRef(null);
    const initializedRef = useRef(false);

    useLayoutEffect(() => {
        const group = groupRef.current;
        if (!group) return;

        if (isMotionDisabled()) {
            controllerRef.current?.destroy();
            controllerRef.current = null;
            initializedRef.current = false;
            delete group.dataset.tabMotion;
            return;
        }

        if (!controllerRef.current) {
            controllerRef.current = createClipPillController(group, {
                pillClass: 'gov-tab-motion-indicator',
                axis: 'horizontal',
                defaultRadius: 8,
            });
        }

        group.dataset.tabMotion = '';
        const controller = controllerRef.current;
        const selected = group.querySelector(selector);
        if (!selected) {
            controller.snap(null);
            initializedRef.current = false;
            return;
        }

        // Copy settled visual treatment from the selected tab so the pill matches light/dark theme.
        const prevBg = selected.style.background;
        const prevShadow = selected.style.boxShadow;
        selected.style.background = '';
        selected.style.boxShadow = '';
        const style = getComputedStyle(selected);
        controller.pill.style.backgroundColor = style.backgroundColor;
        controller.pill.style.boxShadow = style.boxShadow;
        controller.pill.style.borderBottom = style.borderBottom;
        selected.style.background = prevBg;
        selected.style.boxShadow = prevShadow;

        const prevTarget = group.querySelector('[data-tab-motion-target]');
        if (prevTarget && prevTarget !== selected) delete prevTarget.dataset.tabMotionTarget;
        selected.dataset.tabMotionTarget = '';

        if (!initializedRef.current) {
            controller.snap(selected);
            initializedRef.current = true;
        } else {
            controller.moveTo(selected);
        }
    }, [groupRef, selector, value, layoutKey]);

    useEffect(() => {
        const group = groupRef.current;
        if (!group || typeof ResizeObserver === 'undefined') return undefined;
        let rafId = 0;
        const ro = new ResizeObserver(() => {
            if (rafId) cancelAnimationFrame(rafId);
            rafId = requestAnimationFrame(() => {
                rafId = 0;
                const active = groupRef.current?.querySelector(selector);
                controllerRef.current?.syncOnResize(active);
            });
        });
        ro.observe(group);
        return () => {
            if (rafId) cancelAnimationFrame(rafId);
            ro.disconnect();
        };
    }, [groupRef, selector]);

    useLayoutEffect(() => {
        const group = groupRef.current;
        return () => {
            controllerRef.current?.destroy();
            controllerRef.current = null;
            initializedRef.current = false;
            if (group) {
                delete group.dataset.tabMotion;
                group.querySelectorAll('[data-tab-motion-target]').forEach(el => {
                    delete el.dataset.tabMotionTarget;
                });
            }
        };
    }, [groupRef]);
}
