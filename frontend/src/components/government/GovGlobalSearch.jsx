import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { ArrowUpRight, Search, X } from 'lucide-react';
import { useGovernmentData } from '../../utils/governmentApi';
import { animatePanelReveal } from './govMotion';
import { GOVERNMENT_NAV_GROUPS } from './navigation';
import './gov-global-search.css';

const EXTRA_PAGES = [
    { id: 'projects', label: 'Projects', to: '/gov/projects' },
    { id: 'obo', label: 'Building inspections', to: '/gov/obo' },
    { id: 'financial-history', label: 'Historical procurement', to: '/gov/financial-history' },
];
const PAGES = [...GOVERNMENT_NAV_GROUPS.flatMap(group => group.items), ...EXTRA_PAGES];
const LABELS = { ...Object.fromEntries(PAGES.map(page => [page.id, page.label])), records: 'Documents' };

export default function GovGlobalSearch({ pending = false, panels = [] }) {
    const [query, setQuery] = useState('');
    const [requested, setRequested] = useState('');
    const [open, setOpen] = useState(false);
    const input = useRef(null);
    const list = useRef(null);
    const id = useId();
    const location = useLocation();
    const term = query.trim().replace(/\s+/g, ' ');
    const show = open && term.length >= 2;
    const ready = show && requested === term;
    const search = useGovernmentData(ready ? `/api/gov/search?${new URLSearchParams({ q: requested })}` : null);

    useEffect(() => {
        if (!show) return;
        const timer = setTimeout(() => setRequested(term), 220);
        return () => clearTimeout(timer);
    }, [show, term]);
    useEffect(() => { setOpen(false); setQuery(''); }, [location.key]);
    useLayoutEffect(() => {
        if (!show || !list.current) return;
        const tl = animatePanelReveal(list.current, {
            fromX: 0,
            fromY: -8,
            duration: 0.34,
            staggerSelector: '[data-search-result]',
            maxStagger: 8,
        });
        return () => tl?.kill();
    }, [show, requested]);

    const data = ready && !search.loading && !search.error ? search.data : null;
    const words = term.toLocaleLowerCase().split(' ');
    const matches = label => words.every(word => label.toLocaleLowerCase().includes(word));
    const destinations = PAGES.filter(page => data?.modules?.includes(page.id) && matches(page.label));
    const matchedPanels = show ? panels.filter(panel => matches(panel.label)) : [];
    const groups = data?.groups ?? [];
    const total = groups.reduce((count, group) => count + group.items.length, 0) + destinations.length + matchedPanels.length;
    const loading = show && (!ready || search.loading);

    function handleKeys(event) {
        if (event.key === 'Escape' && open) {
            event.preventDefault();
            event.stopPropagation();
            input.current?.focus();
            setOpen(false);
        }
        if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
        const links = Array.from(list.current?.querySelectorAll('[data-search-result]') || []);
        if (!links.length) return;
        event.preventDefault();
        const active = links.indexOf(document.activeElement);
        const next = event.key === 'ArrowDown' ? active + 1 : active === -1 ? links.length - 1 : active - 1;
        (links[next] || input.current)?.focus();
    }

    function jumpToPanel(panel) {
        const section = document.getElementById(panel.id);
        if (!section) return;
        section.focus({ preventScroll: true });
        section.scrollIntoView({ block: 'start' });
        setOpen(false);
    }

    if (pending) return <div className="gov-global-search gov-global-search--pending" aria-hidden="true">
        <div className="gov-search"><span className="gov-placeholder"/></div>
    </div>;

    return <form role="search" aria-label="Government workspace" className="gov-global-search" onKeyDown={handleKeys}
        onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false); }}
        onSubmit={event => {
            event.preventDefault();
            setOpen(true);
            if (ready && !loading) list.current?.querySelector('[data-search-result]')?.click();
        }}>
        <div className="gov-search gov-global-search__field">
            <label htmlFor={id}><Search size={16} aria-hidden="true"/><span className="sr-only">Search PULSO</span></label>
            <input ref={input} id={id} type="search" value={query} maxLength={120} autoComplete="off"
                aria-controls={show ? `${id}-results` : undefined}
                placeholder="Search PULSO" onFocus={() => setOpen(true)} onChange={event => { setQuery(event.target.value); setOpen(true); }}/>
            {query && <button className="gov-global-search__clear" type="button" aria-label="Clear search" onClick={() => { setQuery(''); input.current?.focus(); }}><X size={15}/></button>}
        </div>
        {show && <div ref={list} id={`${id}-results`} className="gov-global-search__results">
            <p className={total && !loading && !search.error ? 'sr-only' : 'gov-global-search__message'} role="status">
                {loading ? 'Searching…' : search.error ? 'Search is temporarily unavailable.' : total
                    ? `${total} ${total === 1 ? 'result' : 'results'}` : 'No matches in your permitted records or pages.'}
            </p>
            {search.error && !loading && <button className="gov-button" type="button" onClick={search.reload}>Retry search</button>}
            {groups.map(group => <section key={group.module} aria-label={LABELS[group.module]}>
                <h2>{LABELS[group.module]}</h2>
                <ul>{group.items.map(item => <li key={item.url}><Link data-search-result to={item.url}>
                    <span className="gov-global-search__reference">{item.reference}</span>
                    {item.title && item.title !== item.reference && <span>{item.title}</span>}
                    <ArrowUpRight size={13} aria-hidden="true"/>
                </Link></li>)}</ul>
                {group.has_more && <p className="gov-global-search__message">More matches. Refine your search to narrow the results.</p>}
            </section>)}
            {destinations.length > 0 && <section aria-label="Pages">
                <h2>Pages</h2>
                <ul>{destinations.map(page => <li key={page.id}><Link data-search-result to={page.to}>{page.label}<ArrowUpRight size={13} aria-hidden="true"/></Link></li>)}</ul>
            </section>}
            {matchedPanels.length > 0 && <section aria-label="On this page">
                <h2>On this page</h2>
                <ul>{matchedPanels.map(panel => <li key={panel.id}><button type="button" data-search-result onClick={() => jumpToPanel(panel)}>{panel.label}<ArrowUpRight size={13} aria-hidden="true"/></button></li>)}</ul>
            </section>}
        </div>}
    </form>;
}
