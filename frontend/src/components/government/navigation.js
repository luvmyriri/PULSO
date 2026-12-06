import {
    ClipboardList, Wrench, Building2, BarChart2, Megaphone, Inbox,
    FileArchive, ShieldCheck, LayoutDashboard, Settings, Smartphone,
} from 'lucide-react';

export const GOVERNMENT_NAV_GROUPS = [
    {
        name: 'Workspace',
        items: [
            {
                id: 'overview',
                label: 'Dashboard',
                icon: LayoutDashboard,
                to: '/gov/overview',
                matches: ['/gov/overview'],
            },
            {
                id: 'my-work',
                legacyIds: ['dashboard', 'today', 'my-work'],
                label: 'My Work',
                icon: Inbox,
                to: '/gov/dashboard',
                matches: ['/gov/dashboard', '/gov/my-dashboard', '/gov/my-work', '/gov/today'],
            },
        ],
    },
    {
        name: 'Operations',
        items: [
            {
                id: 'reports',
                legacyIds: ['reports', 'map'],
                label: 'Reports',
                icon: ClipboardList,
                to: '/gov/reports',
                matches: ['/gov/reports', '/gov/citizen-reports', '/gov/map', '/dispatcher'],
            },
            {
                id: 'work-orders',
                legacyIds: ['work-orders', 'projects', 'obo'],
                label: 'Work Orders',
                icon: Wrench,
                to: '/gov/work-orders',
                matches: ['/gov/work-orders', '/gov/projects', '/gov/delivery', '/gov/obo'],
            },
            {
                id: 'field',
                legacyIds: ['field-pwa', 'dispatch-field'],
                label: 'Field PWA',
                icon: Smartphone,
                to: '/field',
                matches: ['/field', '/gov/field'],
            },
            {
                id: 'assets',
                legacyIds: ['assets'],
                label: 'Infrastructure',
                icon: Building2,
                to: '/gov/assets',
                matches: ['/gov/assets'],
            },
            {
                id: 'records',
                legacyIds: ['records'],
                label: 'Records',
                icon: FileArchive,
                to: '/gov/records-workspace?view=registry&tab=registry',
                matches: ['/gov/records-workspace', '/gov/records', '/gov/document-registry', '/gov/timeline', '/gov/audit-logs', '/gov/financial-history'],
            },
        ],
    },
    {
        name: 'Insight',
        items: [
            {
                id: 'analytics',
                legacyIds: ['analytics', 'insights'],
                label: 'Report Analysis',
                icon: BarChart2,
                to: '/gov/insights?view=analytics&tab=analytics',
                matches: ['/gov/insights', '/gov/analytics', '/management', '/gov/bi'],
                excludeView: 'predictive',
            },
            {
                id: 'predictive',
                label: 'Predictive Maintenance',
                icon: ShieldCheck,
                to: '/gov/insights?view=predictive',
                matches: ['/gov/predictive'],
                requiredView: 'predictive',
            },
        ],
    },
    {
        name: 'Public Communication',
        items: [
            {
                id: 'announcements',
                legacyIds: ['announcements', 'updates'],
                label: 'Updates',
                icon: Megaphone,
                to: '/gov/announcements',
                matches: ['/gov/notification-deliveries', '/gov/announcements', '/gov/advisories'],
            },
        ],
    },
    {
        name: 'Administration',
        items: [
            {
                id: 'settings',
                legacyIds: ['administration', 'staff', 'users', 'residents'],
                label: 'Administration',
                icon: Settings,
                to: '/gov/administration?view=staff',
                matches: ['/gov/administration', '/gov/settings', '/gov/users', '/gov/residents'],
            },
        ],
    },
];

export function matchesGovernmentNavigation(item, { pathname, search }) {
    const view = new URLSearchParams(search).get('view');
    if (item.requiredView && pathname === '/gov/insights') return view === item.requiredView;
    return (!item.excludeView || item.excludeView !== view)
        && item.matches.some(path => pathname === path || pathname.startsWith(path + '/'));
}
