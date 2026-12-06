/* eslint-disable react-refresh/only-export-components */
import React, { createContext, useContext, useEffect, useRef, useState, useCallback } from 'react';
import { flushSync } from 'react-dom';

export const ThemeContext = createContext();

export const APPEARANCE_OPTIONS = [
    { id: 'light', label: 'Light' },
    { id: 'dark', label: 'Dark' },
    { id: 'system', label: 'System' },
];

/**
 * Temporarily disables all CSS transitions during theme switching.
 * Prevents sluggish intermediate rendering, color fading delays, and visual lag.
 */
const disableTransitions = () => {
    if (typeof document === 'undefined') return () => {};
    const css = document.createElement('style');
    css.appendChild(
        document.createTextNode(
            `*,*::before,*::after{-webkit-transition:none!important;-moz-transition:none!important;-o-transition:none!important;-ms-transition:none!important;transition:none!important}`
        )
    );
    document.head.appendChild(css);
    return () => {
        // Force browser layout reflow so new theme styles apply instantaneously
        (() => window.getComputedStyle(document.body))();
        setTimeout(() => {
            if (css.parentNode) {
                document.head.removeChild(css);
            }
        }, 1);
    };
};

/**
 * Detects the current operating system / browser preferred color scheme.
 */
const getSystemTheme = () => {
    if (typeof window === 'undefined' || !window.matchMedia) return 'light';
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
};

/**
 * Resolves the active theme ('light' | 'dark') given a mode ('light' | 'dark' | 'system').
 */
const resolveTheme = (mode) => {
    if (mode === 'system') return getSystemTheme();
    return mode === 'light' ? 'light' : 'dark';
};

export function ThemeProvider({ children }) {
    // 1. Initial Theme Mode ('light' | 'dark' | 'system')
    const [themeMode, setThemeModeState] = useState(() => {
        if (typeof window === 'undefined') return 'light';
        const savedMode = localStorage.getItem('pulso_theme_mode');
        if (savedMode === 'light' || savedMode === 'dark' || savedMode === 'system') {
            return savedMode;
        }
        const legacy = localStorage.getItem('pulso_theme') || localStorage.getItem('theme');
        if (legacy === 'light' || legacy === 'dark') {
            return legacy;
        }
        return 'light';
    });

    // 2. Resolved Active Theme ('light' | 'dark')
    const [theme, setTheme] = useState(() => resolveTheme(themeMode));
    const themeRequest = useRef(0);
    const activeWave = useRef(null);

    const isDark = theme === 'dark';

    const updateStatusBarColor = useCallback((activeIsDark) => {
        if (typeof document === 'undefined') return;
        const workspace = document.querySelector('.gov-experience');
        const color = (workspace && getComputedStyle(workspace).getPropertyValue('--gov-chrome').trim())
            || (activeIsDark ? '#070a12' : '#f8f7f5');
        let metaTheme = document.querySelector('meta[name="theme-color"]:not([media])');
        if (!metaTheme) {
            metaTheme = document.createElement('meta');
            metaTheme.setAttribute('name', 'theme-color');
            document.head.appendChild(metaTheme);
        }
        metaTheme.setAttribute('content', color);

        const lightMeta = document.querySelector('meta[name="theme-color"][media*="light"]');
        if (lightMeta) lightMeta.setAttribute('content', color);
        const darkMeta = document.querySelector('meta[name="theme-color"][media*="dark"]');
        if (darkMeta) darkMeta.setAttribute('content', color);
    }, []);

    const applyThemeToDom = useCallback((activeTheme) => {
        if (typeof document === 'undefined') return;
        const root = window.document.documentElement;
        root.classList.remove('theme-transitioning');
        root.classList.remove('light', 'dark');
        const activeDark = activeTheme === 'dark';
        root.classList.add(activeDark ? 'dark' : 'light');
        root.setAttribute('data-theme', activeDark ? 'dark' : 'light');
        root.style.colorScheme = activeDark ? 'dark' : 'light';
        updateStatusBarColor(activeDark);
    }, [updateStatusBarColor]);

    // Apply active theme to document root on change
    useEffect(() => {
        applyThemeToDom(theme);
    }, [theme, applyThemeToDom]);

    // Listen to OS / Browser system color scheme changes when themeMode is 'system'
    useEffect(() => {
        if (themeMode !== 'system') return;
        if (typeof window === 'undefined' || !window.matchMedia) return;

        const mediaQuery = window.matchMedia('(prefers-color-scheme: dark)');
        const handleSystemChange = (e) => {
            themeRequest.current += 1;
            activeWave.current?.skipTransition();
            const nextTheme = e.matches ? 'dark' : 'light';
            const enableTransitions = disableTransitions();
            setTheme(nextTheme);
            applyThemeToDom(nextTheme);
            enableTransitions();
        };

        if (mediaQuery.addEventListener) {
            mediaQuery.addEventListener('change', handleSystemChange);
        } else if (mediaQuery.addListener) {
            mediaQuery.addListener(handleSystemChange);
        }

        return () => {
            if (mediaQuery.removeEventListener) {
                mediaQuery.removeEventListener('change', handleSystemChange);
            } else if (mediaQuery.removeListener) {
                mediaQuery.removeListener(handleSystemChange);
            }
        };
    }, [themeMode, applyThemeToDom]);

    /**
     * Switch theme mode ('light' | 'dark' | 'system').
     */
    const changeTheme = useCallback((newMode, trigger) => {
        const validMode = (newMode === 'light' || newMode === 'dark' || newMode === 'system') ? newMode : 'system';
        const resolved = resolveTheme(validMode);
        const root = document.documentElement;
        const request = ++themeRequest.current;
        activeWave.current?.skipTransition();

        function commit() {
            if (request !== themeRequest.current) return;
            const enableTransitions = root.dataset.theme !== resolved ? disableTransitions() : null;
            setThemeModeState(validMode);
            setTheme(resolved);
            applyThemeToDom(resolved);
            try {
                localStorage.setItem('pulso_theme_mode', validMode);
                localStorage.setItem('pulso_theme', resolved);
                localStorage.setItem('theme', resolved);
            } catch { /* Storage is optional. */ }
            enableTransitions?.();
        }

        const canReveal = trigger?.closest('.gov-experience')
            && root.dataset.theme !== resolved
            && !trigger.closest('dialog[open]')
            && !window.matchMedia('(prefers-reduced-motion: reduce), (forced-colors: active)').matches
            && document.startViewTransition
            && CSS.supports('selector(:active-view-transition-type(pulso-theme))');
        if (!canReveal) {
            commit();
            return;
        }

        const bounds = trigger.getBoundingClientRect();
        const x = bounds.left + bounds.width / 2;
        const y = bounds.top + bounds.height / 2;
        const radius = Math.hypot(Math.max(x, window.innerWidth - x), Math.max(y, window.innerHeight - y));
        root.style.setProperty('--theme-wave-x', `${x}px`);
        root.style.setProperty('--theme-wave-y', `${y}px`);
        root.style.setProperty('--theme-wave-radius', `${Math.ceil(radius)}px`);

        const wave = document.startViewTransition({
            update: () => flushSync(commit),
            types: ['pulso-theme'],
        });
        activeWave.current = wave;
        wave.finished.catch(() => {}).finally(() => {
            if (activeWave.current !== wave) return;
            activeWave.current = null;
            root.style.removeProperty('--theme-wave-x');
            root.style.removeProperty('--theme-wave-y');
            root.style.removeProperty('--theme-wave-radius');
        });
    }, [applyThemeToDom]);

    return (
        <ThemeContext.Provider value={{
            theme,
            themeMode,
            changeTheme,
            setThemeMode: changeTheme,
            isDark
        }}>
            {children}
        </ThemeContext.Provider>
    );
}

export function useTheme() {
    return useContext(ThemeContext);
}
