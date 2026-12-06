import { useEffect, useState } from 'react';
import { API_BASE_URL } from './apiBase';
import { getAuthToken } from './authSession';
import { fetchReportMapPages, fetchReportPages } from './reportPages';

async function requestPage(path, { method = 'GET', body, signal, headers = {} } = {}) {
    const token = getAuthToken();
    const multipart = body instanceof FormData;
    const response = await fetch(`${API_BASE_URL}${path}`, {
        method,
        signal,
        headers: {
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
            ...(body !== undefined && !multipart ? { 'Content-Type': 'application/json' } : {}),
            ...headers,
        },
        ...(body !== undefined ? { body: multipart ? body : JSON.stringify(body) } : {}),
    });
    const data = response.status === 204 ? null : await response.json().catch(() => null);
    if (!response.ok) {
        const detail = data?.detail;
        const error = new Error(
            response.status === 401
                ? 'Your session has expired. Sign in again to continue.'
                : response.status === 403
                    ? 'Your account does not have access to this action.'
                    : typeof detail === 'string'
                        ? detail
                        : detail?.next_action
                            || (Array.isArray(detail)
                                ? detail.map(e => `${e.loc?.slice(1).join('.') || 'Field'}: ${e.msg}`).join('; ')
                                : `The request could not be completed (HTTP ${response.status}). Try again.`),
        );
        error.status = response.status;
        throw error;
    }
    return data;
}

const responseCache = new Map();
const inflightRequests = new Map();
const reportsCache = new Map();
const inflightReports = new Map();

const CACHE_TTL_MS = 60000;
const STALE_TIME_MS = 12000;
const NAVIGATION_STALE_MS = 60000;
const REPORTS_STALE_MS = 15000;

function getCacheKey(path) {
    if (!path) return null;
    const token = getAuthToken();
    return token ? `${token}:${path}` : null;
}

function getStaleMs(path) {
    return path === '/api/gov/navigation' ? NAVIGATION_STALE_MS : STALE_TIME_MS;
}

function getCachedEntry(key, path) {
    if (!key) return null;
    const entry = responseCache.get(key);
    if (!entry) return null;
    const age = Date.now() - entry.savedAt;
    if (age > CACHE_TTL_MS && path !== '/api/gov/navigation') {
        responseCache.delete(key);
        return null;
    }
    return { ...entry, isFresh: age < getStaleMs(path) };
}

export function invalidateGovernmentCache({ clearNavigation = false } = {}) {
    reportsCache.clear();
    if (clearNavigation) {
        responseCache.clear();
        inflightRequests.clear();
        inflightReports.clear();
        return;
    }
    for (const key of Array.from(responseCache.keys())) {
        if (!key.endsWith(':/api/gov/navigation')) responseCache.delete(key);
    }
}

if (typeof window !== 'undefined') {
    window.addEventListener('pulso:auth-cleared', () => {
        invalidateGovernmentCache({ clearNavigation: true });
    });
}

export async function governmentRequest(path, options = {}) {
    const method = (options.method || 'GET').toUpperCase();
    const data = await requestPage(path, options);
    if (method !== 'GET') {
        // Invalidate cached GET reads after any mutation so lists/dashboards stay authoritative.
        invalidateGovernmentCache({ clearNavigation: path.startsWith('/api/admin/') });
    }
    if (method === 'GET' && path.split('?')[0] === '/api/gov/report-map' && data && Object.hasOwn(data, 'next_skip')) {
        return fetchReportMapPages({ path, first: data, request: nextPath => requestPage(nextPath, options) });
    }
    return data;
}

function fetchGovernmentCached(path, { force = false } = {}) {
    const key = getCacheKey(path);
    if (!key) return governmentRequest(path);

    if (!force) {
        const entry = getCachedEntry(key, path);
        if (entry?.isFresh) {
            return Promise.resolve(entry.data);
        }
        const existing = inflightRequests.get(key);
        if (existing) return existing;
    }

    const promise = governmentRequest(path).then(data => {
        if (getCacheKey(path) === key) {
            responseCache.set(key, { data, fetchedAt: new Date(), savedAt: Date.now() });
        }
        return data;
    }).catch(error => {
        if (error.status === 401 || error.status === 403) {
            responseCache.delete(key);
        }
        throw error;
    }).finally(() => {
        if (inflightRequests.get(key) === promise) {
            inflightRequests.delete(key);
        }
    });

    inflightRequests.set(key, promise);
    return promise;
}

export function prefetchGovernmentData(path) {
    if (!path) return;
    const key = getCacheKey(path);
    if (!key) return;
    const entry = getCachedEntry(key, path);
    if (entry?.isFresh || inflightRequests.has(key)) return;
    fetchGovernmentCached(path).catch(() => {});
}

export function getCachedReports(scopeKey = '') {
    const token = getAuthToken();
    if (!token) return null;
    const key = `${token}:reports:${scopeKey}`;
    const entry = reportsCache.get(key);
    if (!entry) return null;
    const age = Date.now() - entry.savedAt;
    if (age > CACHE_TTL_MS) {
        reportsCache.delete(key);
        return null;
    }
    return { ...entry, isFresh: age < REPORTS_STALE_MS };
}

export function fetchReportsCached({ scopeKey = '', scope, force = false } = {}) {
    const token = getAuthToken();
    if (!token) {
        return Promise.reject(new Error('Staff session is unavailable. Sign in again to load reports.'));
    }
    const key = `${token}:reports:${scopeKey}`;
    if (!force) {
        const entry = getCachedReports(scopeKey);
        if (entry?.isFresh) {
            return Promise.resolve({ data: entry.data, fetchedAt: entry.fetchedAt });
        }
        const existing = inflightReports.get(key);
        if (existing) return existing;
    }

    const queryScope = scope ?? new URLSearchParams(scopeKey || undefined);
    if (!queryScope.has('limit')) queryScope.set('limit', '1000');

    const promise = fetchReportPages({ baseUrl: API_BASE_URL, token, scope: queryScope }).then(data => {
        const fetchedAt = new Date();
        if (getAuthToken() === token) {
            reportsCache.set(key, { data, fetchedAt, savedAt: Date.now() });
        }
        return { data, fetchedAt };
    }).finally(() => {
        if (inflightReports.get(key) === promise) {
            inflightReports.delete(key);
        }
    });

    inflightReports.set(key, promise);
    return promise;
}

export function prefetchReportsCached(scopeKey = '') {
    const token = getAuthToken();
    if (!token) return;
    const key = `${token}:reports:${scopeKey}`;
    const entry = getCachedReports(scopeKey);
    if (entry?.isFresh || inflightReports.has(key)) return;
    const scope = new URLSearchParams(scopeKey || undefined);
    scope.set('limit', '1000');
    fetchReportsCached({ scopeKey, scope }).catch(() => {});
}

export function useGovernmentData(path, { pollMs = 0 } = {}) {
    const cacheKey = getCacheKey(path);
    const cachedEntry = getCachedEntry(cacheKey, path);
    const [state, setState] = useState(() => cachedEntry
        ? { path, data: cachedEntry.data, loading: false, error: '', fetchedAt: cachedEntry.fetchedAt }
        : { path: null, data: null, loading: true, error: '', fetchedAt: null });
    const [revision, setRevision] = useState(0);
    useEffect(() => {
        if (!path || !pollMs) return undefined;
        const timer = setInterval(() => { if (document.visibilityState === 'visible') setRevision(r => r + 1); }, pollMs);
        return () => clearInterval(timer);
    }, [path, pollMs]);
    useEffect(() => {
        if (!path) return undefined;
        let cancelled = false;
        const force = revision > 0;
        const key = getCacheKey(path);
        const cached = getCachedEntry(key, path);
        const basePath = path.split('?')[0];

        if (!force && cached?.isFresh) {
            setState({ path, data: cached.data, loading: false, error: '', fetchedAt: cached.fetchedAt });
            return undefined;
        }

        setState(s => {
            const sameEndpoint = s.path && s.path.split('?')[0] === basePath;
            return {
                ...s,
                path,
                data: cached ? cached.data : (sameEndpoint ? s.data : null),
                fetchedAt: cached ? cached.fetchedAt : (sameEndpoint ? s.fetchedAt : null),
                loading: !cached,
                error: '',
            };
        });

        fetchGovernmentCached(path, { force }).then(data => {
            if (!cancelled) {
                const latest = getCachedEntry(key, path);
                setState({ path, data, loading: false, error: '', fetchedAt: latest?.fetchedAt ?? new Date() });
            }
        }).catch(error => {
            if (!cancelled) {
                const accessDenied = error.status === 401 || error.status === 403;
                setState(s => ({ ...s, path, data: accessDenied ? null : s.data, fetchedAt: accessDenied ? null : s.fetchedAt, loading: false, error: error.message }));
            }
        });
        return () => { cancelled = true; };
    }, [path, revision]);
    const effectiveData = state.path === path ? state.data : (cachedEntry?.data ?? null);
    const effectiveLoading = Boolean(path) && !effectiveData && (state.path !== path || state.loading);
    return { ...state, data: effectiveData, error: state.path === path ? state.error : '', loading: effectiveLoading, reload: () => setRevision(r => r + 1) };
}
