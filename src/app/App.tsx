import { Component, lazy, Suspense, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Link, NavLink, Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import {
  Activity,
  AlertTriangle,
  Bell,
  Blocks,
  BookOpenCheck,
  ChevronLeft,
  ChevronRight,
  CircleGauge,
  FileClock,
  HardDrive,
  LayoutDashboard,
  LogOut,
  Menu,
  Search,
  Settings,
  UserRound,
  Workflow,
  X,
  type LucideIcon,
} from 'lucide-react';
import { useOps } from './OpsProvider';
import { Button, formatDate } from '../components/ui/Shared';
import { useAuth } from '../auth/AuthProvider';
import { clearDemoModeOverride } from '../config/dataMode';
import { canAccessWorkspacePage } from './navigationAccess';

type Icon = LucideIcon;
const groups: Array<{ label: string; items: Array<{ label: string; path: string; icon: Icon }> }> =
  [
    {
      label: 'OVERVIEW',
      items: [{ label: 'Command Center', path: '/dashboard', icon: LayoutDashboard }],
    },
    {
      label: 'OBSERVABILITY',
      items: [
        { label: 'Infrastructure', path: '/infrastructure', icon: Blocks },
        { label: 'Incidents', path: '/incidents', icon: AlertTriangle },
        { label: 'Event Stream', path: '/events', icon: Activity },
      ],
    },
    {
      label: 'RESPONSE',
      items: [
        { label: 'Remediation Center', path: '/remediation', icon: Workflow },
        { label: 'Recovery History', path: '/recovery', icon: FileClock },
      ],
    },
    { label: 'GOVERNANCE', items: [{ label: 'Audit Logs', path: '/audit', icon: BookOpenCheck }] },
    {
      label: 'SYSTEM',
      items: [
        { label: 'Profile', path: '/profile', icon: UserRound },
        { label: 'Settings', path: '/settings', icon: Settings },
      ],
    },
  ];
const titles: Record<string, string> = {
  '/dashboard': 'Command Center',
  '/infrastructure': 'Infrastructure',
  '/incidents': 'Incidents',
  '/events': 'Event Stream',
  '/remediation': 'Remediation Center',
  '/recovery': 'Recovery History',
  '/audit': 'Audit Logs',
  '/profile': 'Profile',
  '/settings': 'Settings',
};
const DashboardPage = lazy(() =>
  import('../features/Dashboard').then((module) => ({ default: module.DashboardPage })),
);
const InfrastructurePage = lazy(() =>
  import('../features/Records').then((module) => ({ default: module.InfrastructurePage })),
);
const IncidentsPage = lazy(() =>
  import('../features/Records').then((module) => ({ default: module.IncidentsPage })),
);
const EventsPage = lazy(() =>
  import('../features/Records').then((module) => ({ default: module.EventsPage })),
);
const IncidentDetailPage = lazy(() =>
  import('../features/IncidentDetail').then((module) => ({ default: module.IncidentDetailPage })),
);
const RemediationPage = lazy(() =>
  import('../features/Workflow').then((module) => ({ default: module.RemediationPage })),
);
const RecoveryPage = lazy(() =>
  import('../features/Workflow').then((module) => ({ default: module.RecoveryPage })),
);
const AuditPage = lazy(() =>
  import('../features/Workflow').then((module) => ({ default: module.AuditPage })),
);
const SettingsPage = lazy(() =>
  import('../features/Workflow').then((module) => ({ default: module.SettingsPage })),
);
const ProfilePage = lazy(() =>
  import('../features/Profile').then((module) => ({ default: module.ProfilePage })),
);

export function App() {
  const { data, service, runtime, toast } = useOps();
  const auth = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const [commandOpen, setCommandOpen] = useState(false);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [clock, setClock] = useState(new Date());
  useEffect(() => {
    const timer = window.setInterval(() => setClock(new Date()), 30000);
    return () => window.clearInterval(timer);
  }, []);
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const typing = target?.matches('input, textarea, select, [contenteditable="true"]');
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k' && !typing) {
        event.preventDefault();
        setCommandOpen(true);
      } else if (event.key === 'Escape') {
        setCommandOpen(false);
        setNotificationsOpen(false);
        setMobileNavOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);
  const activeTitle = location.pathname.startsWith('/incidents/')
    ? 'Incident detail'
    : location.pathname === '/events' && service.mode === 'aws'
      ? 'Event Records'
      : (titles[location.pathname] ?? 'Command Center');
  const unread = data.notifications.filter((item) => !item.read).length;
  const visibleGroups = groups
    .map((group) => ({
      ...group,
      items: group.items.filter((item) => canAccessWorkspacePage(item.path, auth)),
    }))
    .filter((group) => group.items.length > 0);
  const menu = (
    <>
      {visibleGroups.map((group) => (
        <div className="nav-group" key={group.label}>
          <div className="nav-label">{group.label}</div>
          {group.items.map(({ label, path, icon: IconComponent }) => (
            <NavLink
              key={path}
              to={path}
              title={data.settings.collapsedSidebar ? label : undefined}
              className={({ isActive }) => `nav-item ${isActive ? 'active' : ''}`}
              onClick={() => setMobileNavOpen(false)}
            >
              <IconComponent size={17} strokeWidth={1.7} />
              <span>
                {label === 'Event Stream' && service.mode === 'aws' ? 'Event Records' : label}
              </span>
            </NavLink>
          ))}
        </div>
      ))}
    </>
  );
  return (
    <div
      className={`app-frame ${data.settings.collapsedSidebar ? 'sidebar-collapsed' : ''} ${data.settings.compactTables ? 'compact-tables' : ''}`}
    >
      <aside className={`sidebar ${mobileNavOpen ? 'mobile-open' : ''}`}>
        <Link to="/dashboard" className="brand">
          <div className="brand-symbol">
            <span />
            <span />
            <span />
          </div>
          <div className="brand-words">
            <strong>OpsSentinel</strong>
            <small>CLOUD OPERATIONS</small>
          </div>
          <span
            className="brand-mobile-x"
            onClick={(event) => {
              event.preventDefault();
              setMobileNavOpen(false);
            }}
          >
            <X size={16} />
          </span>
        </Link>
        <div className="sidebar-nav">{menu}</div>
        <div className="sidebar-bottom">
          <div className="environment-select">
            <span className="env-small-dot" />
            <select
              aria-label="Selected environment"
              value={data.selectedEnvironment}
              onChange={(event) => {
                void service.setEnvironment(event.target.value);
                toast(`Environment view set to ${event.target.value}`, 'info');
              }}
            >
              <option>Production</option>
              <option>Staging</option>
              <option>Development</option>
            </select>
          </div>
          <div className="user-block">
            <div className="avatar">AD</div>
            <div className="user-copy">
              <strong>
                {auth.user?.displayName ??
                  auth.user?.email ??
                  `Operator ${auth.user?.subject.slice(0, 8) ?? ''}`}
              </strong>
              <span>
                {auth.user?.roles.length
                  ? auth.user.roles.join(' · ')
                  : auth.user?.demoAccountType === 'registered'
                    ? 'Read-only demo account'
                    : 'No application role'}
              </span>
            </div>
            <button
              className="collapse-button auth-signout"
              onClick={() => void auth.logout()}
              aria-label="Sign out"
              title="Sign out"
            >
              <LogOut size={14} />
            </button>
            <button
              className="collapse-button"
              onClick={() =>
                void service.updateSettings({ collapsedSidebar: !data.settings.collapsedSidebar })
              }
              aria-label={data.settings.collapsedSidebar ? 'Expand sidebar' : 'Collapse sidebar'}
            >
              {data.settings.collapsedSidebar ? (
                <ChevronRight size={15} />
              ) : (
                <ChevronLeft size={15} />
              )}
            </button>
          </div>
        </div>
      </aside>
      {mobileNavOpen && (
        <button
          aria-label="Close navigation"
          className="mobile-backdrop"
          onClick={() => setMobileNavOpen(false)}
        />
      )}
      <div className="main-shell">
        <header className="topbar">
          <div className="topbar-left">
            <button
              className="mobile-menu icon-button"
              aria-label="Open navigation"
              onClick={() => setMobileNavOpen(true)}
            >
              <Menu size={18} />
            </button>
            <div className="breadcrumbs">
              <Link to="/dashboard">OpsSentinel</Link>
              <ChevronRight size={13} />
              {location.pathname.startsWith('/incidents/') && (
                <>
                  <Link to="/incidents">Incidents</Link>
                  <ChevronRight size={13} />
                </>
              )}
              <strong>{activeTitle}</strong>
            </div>
            <span className="top-environment">
              <i />
              {data.selectedEnvironment.toUpperCase()}
            </span>
          </div>
          <div className="topbar-tools">
            <span className={`demo-chip ${service.mode === 'aws' ? 'aws-chip' : ''}`}>
              <span />
              {service.mode === 'demo' ? 'DEMO MODE' : 'AWS API'}
            </span>
            {service.mode === 'demo' && import.meta.env.VITE_DATA_MODE?.trim() === 'aws' && (
              <button
                className="demo-mode-return"
                onClick={() => {
                  clearDemoModeOverride(window.localStorage);
                  window.location.assign('/');
                }}
                type="button"
              >
                Return to AWS
              </button>
            )}
            <button
              className={`connection-status connection-${runtime.state}`}
              title={runtime.message ?? runtime.apiBaseUrl ?? 'Local demonstration workspace'}
              onClick={() => {
                if (service.mode === 'aws') void service.refresh();
              }}
            >
              <span />
              {service.mode === 'demo'
                ? 'Local workspace'
                : runtime.state === 'connected'
                  ? 'API connected'
                  : runtime.state === 'loading'
                    ? 'Connecting'
                    : 'API unavailable'}
            </button>
            <button className="top-search" onClick={() => setCommandOpen(true)}>
              <Search size={14} />
              <span>Search or jump to…</span>
              <kbd>⌘ K</kbd>
            </button>
            <div className="notification-wrap">
              <button
                className={`icon-button notification-trigger ${notificationsOpen ? 'selected' : ''}`}
                aria-label={`Notifications${unread ? `, ${unread} unread` : ''}`}
                onClick={() => setNotificationsOpen((open) => !open)}
              >
                <Bell size={17} />
                {unread > 0 && <b>{unread}</b>}
              </button>
              {notificationsOpen && (
                <NotificationPopover close={() => setNotificationsOpen(false)} />
              )}
            </div>
            <time className="top-clock" dateTime={clock.toISOString()}>
              {new Intl.DateTimeFormat('en-IN', {
                hour: '2-digit',
                minute: '2-digit',
                hour12: !data.settings.use24Hour,
                timeZone: data.settings.timeZone,
              }).format(clock)}{' '}
              {data.settings.timeZone.split('/').pop()}
            </time>
            <button
              className="avatar top-avatar"
              aria-label="Open profile and account settings"
              title={`Open profile for ${auth.user?.displayName ?? auth.user?.email ?? 'account'}`}
              onClick={() => navigate('/profile')}
            >
              {auth.user?.displayName?.slice(0, 2).toUpperCase() ?? 'AD'}
            </button>
          </div>
        </header>
        {service.mode === 'aws' && runtime.state !== 'connected' && (
          <div className={`runtime-banner runtime-${runtime.state}`} role="status">
            <span>
              <strong>
                {runtime.state === 'loading'
                  ? 'Connecting to the OpsSentinel API'
                  : 'API data unavailable'}
              </strong>
              <span>
                {runtime.message ??
                  'Loading persisted records. No sample operational data is shown in AWS mode.'}
              </span>
            </span>
            {runtime.state !== 'loading' && (
              <Button size="sm" onClick={() => void service.refresh()}>
                Retry connection
              </Button>
            )}
          </div>
        )}
        <main className="main-content">
          <RouteErrorBoundary key={location.pathname}>
            <Suspense
              fallback={
                <div className="panel route-loading" role="status">
                  <span className="loading-mark" />
                  Opening operational workspace…
                </div>
              }
            >
              <Routes>
                <Route path="/" element={<Navigate to="/dashboard" replace />} />
                <Route path="/dashboard" element={<DashboardPage />} />
                <Route
                  path="/infrastructure"
                  element={
                    canAccessWorkspacePage('/infrastructure', auth) ? (
                      <InfrastructurePage />
                    ) : (
                      <Navigate to="/dashboard" replace />
                    )
                  }
                />
                <Route path="/incidents" element={<IncidentsPage />} />
                <Route path="/incidents/:id" element={<IncidentDetailPage />} />
                <Route
                  path="/events"
                  element={
                    canAccessWorkspacePage('/events', auth) ? (
                      <EventsPage />
                    ) : (
                      <Navigate to="/dashboard" replace />
                    )
                  }
                />
                <Route
                  path="/remediation"
                  element={
                    canAccessWorkspacePage('/remediation', auth) ? (
                      <RemediationPage />
                    ) : (
                      <Navigate to="/dashboard" replace />
                    )
                  }
                />
                <Route path="/profile" element={<ProfilePage />} />
                <Route
                  path="/recovery"
                  element={
                    canAccessWorkspacePage('/recovery', auth) ? (
                      <RecoveryPage />
                    ) : (
                      <Navigate to="/dashboard" replace />
                    )
                  }
                />
                <Route
                  path="/audit"
                  element={
                    canAccessWorkspacePage('/audit', auth) ? (
                      <AuditPage />
                    ) : (
                      <Navigate to="/dashboard" replace />
                    )
                  }
                />
                <Route path="/settings" element={<SettingsPage />} />
                <Route path="*" element={<Navigate to="/dashboard" replace />} />
              </Routes>
            </Suspense>
          </RouteErrorBoundary>
        </main>
        <footer className="app-footer">
          <span>
            {service.mode === 'demo' ? 'Northstar Systems · ap-south-1' : 'OpsSentinel API records'}
          </span>
          <span>
            {service.mode === 'demo'
              ? 'Client-side demonstration data · No AWS connection'
              : 'Persisted records · No live telemetry or automated execution'}
          </span>
        </footer>
      </div>
      {commandOpen && <CommandPalette onClose={() => setCommandOpen(false)} />}
    </div>
  );
}

class RouteErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    if (this.state.failed)
      return (
        <div className="panel route-error" role="alert">
          <div className="route-error-mark">!</div>
          <div>
            <div className="eyebrow">PAGE ERROR</div>
            <h2>This workspace view could not be opened</h2>
            <p>Your records are unchanged. Reload the page or return to the command center.</p>
            <div className="route-error-actions">
              <Button variant="primary" size="sm" onClick={() => window.location.reload()}>
                Reload view
              </Button>
              <Link className="text-button" to="/dashboard">
                Command Center
              </Link>
            </div>
          </div>
        </div>
      );
    return this.props.children;
  }
}

function NotificationPopover({ close }: { close: () => void }) {
  const { data, service, toast } = useOps();
  const navigate = useNavigate();
  return (
    <div className="notification-popover">
      <div className="popover-heading">
        <div>
          <div className="eyebrow">INBOX</div>
          <strong>Notifications</strong>
        </div>
        <button
          className="text-button"
          onClick={() => {
            void service.markAllNotificationsRead();
            toast('All notifications marked as read.', 'info');
          }}
        >
          Mark all read
        </button>
      </div>
      <div className="notification-list">
        {data.notifications.slice(0, 8).map((item) => (
          <button
            className={`notification-row ${item.read ? '' : 'unread'}`}
            key={item.id}
            onClick={() => {
              void service.markNotificationRead(item.id);
              close();
              navigate(item.href);
            }}
          >
            <i className={`notification-dot ${item.severity.toLowerCase()}`} />
            <span>
              <strong>{item.title}</strong>
              <small>{item.detail}</small>
              <time>{formatDate(item.at)}</time>
            </span>
            {!item.read && <b />}
          </button>
        ))}
        {data.notifications.length === 0 && <p className="popover-empty">You’re all caught up.</p>}
      </div>
    </div>
  );
}

function CommandPalette({ onClose }: { onClose: () => void }) {
  const { data, service } = useOps();
  const auth = useAuth();
  const navigate = useNavigate();
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState(0);
  const items = useMemo(() => {
    const pages = groups.flatMap((group) =>
      group.items
        .filter((item) => canAccessWorkspacePage(item.path, auth))
        .map((item) => ({
          label: item.label,
          meta: group.label,
          path: item.path,
          icon: item.icon,
        })),
    );
    const incidents = data.incidents.map((item) => ({
      label: item.title,
      meta: `${item.id} · incident`,
      path: `/incidents/${item.id}`,
      icon: AlertTriangle,
    }));
    const resources = data.resources.map((item) => ({
      label: item.name,
      meta: `${item.id} · resource`,
      path: '/infrastructure',
      icon: HardDrive,
    }));
    const events = data.events.map((item) => ({
      label: item.description,
      meta: `${item.id} · event`,
      path: '/events',
      icon: Activity,
    }));
    const remediations = data.remediations.map((item) => ({
      label: item.action,
      meta: `${item.id} · remediation`,
      path: `/remediation?request=${item.id}`,
      icon: Workflow,
    }));
    const environments = ['Production', 'Staging', 'Development'].map((name) => ({
      label: `Set environment · ${name}`,
      meta: 'SYSTEM',
      path: `env:${name}`,
      icon: CircleGauge,
    }));
    const all = [...pages, ...incidents, ...resources, ...events, ...remediations, ...environments];
    const lower = query.toLowerCase();
    return all
      .filter((item) => `${item.label} ${item.meta}`.toLowerCase().includes(lower))
      .slice(0, 10);
  }, [auth, service.mode, data.incidents, data.resources, data.events, data.remediations, query]);
  const activate = (path: string) => {
    if (path.startsWith('env:')) {
      const environment = path.slice(4);
      void service.setEnvironment(environment);
    } else navigate(path);
    onClose();
  };
  return (
    <div
      className="command-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="command-palette" role="dialog" aria-modal="true" aria-label="Command palette">
        <div className="command-search">
          <Search size={17} />
          <input
            autoFocus
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setSelected(0);
            }}
            onKeyDown={(event) => {
              if (event.key === 'ArrowDown') {
                event.preventDefault();
                setSelected((value) => Math.min(value + 1, items.length - 1));
              }
              if (event.key === 'ArrowUp') {
                event.preventDefault();
                setSelected((value) => Math.max(value - 1, 0));
              }
              if (event.key === 'Enter' && items[selected]) activate(items[selected].path);
            }}
            placeholder="Search pages, incidents, resources…"
          />
          <kbd>ESC</kbd>
        </div>
        <div className="command-caption">
          JUMP TO <span>{items.length} RESULTS</span>
        </div>
        <div className="command-results">
          {items.map((item, index) => {
            const IconComponent = item.icon;
            return (
              <button
                className={`command-result ${selected === index ? 'selected' : ''}`}
                key={`${item.path}-${item.label}`}
                onMouseEnter={() => setSelected(index)}
                onClick={() => activate(item.path)}
              >
                <IconComponent size={16} />
                <span>{item.label}</span>
                <small>{item.meta}</small>
                <ChevronRight size={14} />
              </button>
            );
          })}
          {items.length === 0 && <div className="empty-state">No matching records.</div>}
        </div>
        <div className="command-footer">
          <span>
            <kbd>↑</kbd>
            <kbd>↓</kbd> navigate
          </span>
          <span>
            <kbd>↵</kbd> open
          </span>
          <span>
            <kbd>esc</kbd> close
          </span>
        </div>
      </div>
    </div>
  );
}
