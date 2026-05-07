import { useEffect, useState } from 'react';
import { HouseholdProvider, useHousehold } from './contexts/HouseholdContext.jsx';
import { maybeRunFirstLoginSeed } from './utils/seedDefaults.js';
import { ensureOwnerHouseholdCode, getSettings } from './utils/firestore.js';
import { ALL_MONTH_KEYS, MONTH_NAMES } from './utils/constants.js';
import Login from './pages/Login.jsx';
import Setup from './pages/Setup.jsx';
import Dashboard from './pages/Dashboard.jsx';
import MonthView from './pages/MonthView.jsx';
import AnnualSummary from './pages/AnnualSummary.jsx';
import Settings from './pages/Settings.jsx';
import TransferLog from './pages/TransferLog.jsx';
import NetWorth from './pages/NetWorth.jsx';

export default function App() {
  return (
    <HouseholdProvider>
      <AppInner />
    </HouseholdProvider>
  );
}

function AppInner() {
  const { user, dataUid, loading: authLoading } = useHousehold();
  const currentMonthKey = new Date().toISOString().slice(0, 7);

  const [appState, setAppState] = useState('loading');
  const [page, setPage] = useState('dashboard');
  const [monthKey, setMonthKey] = useState(currentMonthKey);

  useEffect(() => {
    if (authLoading) return;

    if (!user) {
      setAppState('ready');
      return;
    }

    let cancelled = false;

    async function init() {
      setAppState('loading');
      try {
        await maybeRunFirstLoginSeed(user.uid, dataUid);
        if (dataUid === user.uid) {
          await ensureOwnerHouseholdCode(user.uid);
        }
        const settings = await getSettings(dataUid);
        if (!cancelled) setAppState(settings?.setupComplete ? 'ready' : 'setup');
      } catch (err) {
        console.error('App init error:', err);
        if (!cancelled) setAppState('ready');
      }
    }

    init();
    return () => { cancelled = true; };
  }, [authLoading, dataUid, user]);

  if (authLoading || appState === 'loading') {
    return <AppLoading />;
  }

  if (!user) {
    return <Login />;
  }

  if (appState === 'setup') {
    return (
      <Setup
        userUid={user.uid}
        dataUid={dataUid}
        onComplete={(nextMonthKey = currentMonthKey) => {
          setMonthKey(nextMonthKey);
          setPage('dashboard');
          setAppState('ready');
        }}
      />
    );
  }

  return (
    <AppShell page={page} onNavigate={setPage} monthKey={monthKey} onMonthChange={setMonthKey}>
      <PageContent page={page} monthKey={monthKey} />
    </AppShell>
  );
}

const NAV_ITEMS = [
  { id: 'dashboard', label: 'Home', icon: '⌂' },
  { id: 'month', label: 'Month', icon: '◉' },
  { id: 'transfers', label: 'Transfer', icon: '⇄' },
  { id: 'annual', label: 'Review', icon: '◧' },
  { id: 'networth', label: 'Worth', icon: '◆' },
  { id: 'settings', label: 'Settings', icon: '⚙' },
];

function AppShell({ page, onNavigate, monthKey, onMonthChange, children }) {
  return (
    <div className="app-shell">
      <aside className="app-sidebar">
        <div className="sidebar-brand">
          <span className="sidebar-logo">¢</span>
          <span className="sidebar-title">Pennywise</span>
        </div>
        <nav className="sidebar-nav">
          {NAV_ITEMS.map((item) => (
            <button
              key={item.id}
              onClick={() => onNavigate(item.id)}
              className={`sidebar-link${page === item.id ? ' sidebar-link--active' : ''}`}
            >
              <span className="sidebar-icon">{item.icon}</span>
              <span className="sidebar-label">{item.label}</span>
            </button>
          ))}
        </nav>
      </aside>

      <nav className="app-topnav">
        {NAV_ITEMS.map((item) => (
          <button
            key={item.id}
            onClick={() => onNavigate(item.id)}
            className={`topnav-link${page === item.id ? ' topnav-link--active' : ''}`}
          >
            {item.label}
          </button>
        ))}
      </nav>

      <main className="app-main">
        {children}
      </main>

      <MonthSelector monthKey={monthKey} onMonthChange={onMonthChange} />

      <style>{`
        .app-shell {
          min-height: 100vh;
          display: flex;
          background: var(--color-bg);
        }

        /* Desktop sidebar */
        .app-sidebar {
          display: none;
          position: fixed;
          top: 0;
          left: 0;
          bottom: 0;
          width: 220px;
          padding: 1.5rem 1rem;
          flex-direction: column;
          gap: 2rem;
          border-right: 1px solid var(--color-border);
          background: var(--color-surface);
          z-index: 120;
        }

        .sidebar-brand {
          display: flex;
          align-items: center;
          gap: 0.75rem;
          padding: 0.25rem 0.5rem;
        }

        .sidebar-logo {
          font-size: 1.5rem;
          font-weight: 700;
          color: var(--color-primary);
          line-height: 1;
        }

        .sidebar-title {
          font-size: 1.1rem;
          font-weight: 600;
          color: var(--color-text);
          letter-spacing: -0.01em;
        }

        .sidebar-nav {
          display: flex;
          flex-direction: column;
          gap: 0.25rem;
        }

        .sidebar-link {
          display: flex;
          align-items: center;
          gap: 0.75rem;
          padding: 0.7rem 0.85rem;
          border: none;
          border-radius: var(--radius-sm);
          background: transparent;
          color: var(--color-text-secondary);
          font-size: 0.875rem;
          font-weight: 500;
          text-align: left;
          transition: all var(--transition);
        }

        .sidebar-link:hover {
          background: var(--color-primary-muted);
          color: var(--color-primary);
        }

        .sidebar-link--active {
          background: var(--color-primary-muted);
          color: var(--color-primary);
          font-weight: 600;
        }

        .sidebar-icon {
          font-size: 1rem;
          width: 1.25rem;
          text-align: center;
        }

        /* Mobile top nav */
        .app-topnav {
          position: fixed;
          top: 0;
          left: 0;
          right: 0;
          height: 52px;
          display: flex;
          align-items: center;
          justify-content: center;
          gap: 0.125rem;
          padding: 0 0.5rem;
          background: rgba(15, 20, 25, 0.92);
          backdrop-filter: blur(20px);
          -webkit-backdrop-filter: blur(20px);
          border-bottom: 1px solid var(--color-border);
          z-index: 120;
        }

        .topnav-link {
          border: none;
          background: transparent;
          padding: 0.5rem 0.625rem;
          border-radius: var(--radius-sm);
          font-size: 0.7rem;
          font-weight: 600;
          text-transform: uppercase;
          letter-spacing: 0.04em;
          color: var(--color-text-muted);
          transition: all var(--transition);
        }

        .topnav-link--active {
          color: var(--color-primary);
          background: var(--color-primary-muted);
        }

        /* Main content */
        .app-main {
          flex: 1;
          padding-top: 60px;
          padding-bottom: 7rem;
          min-height: 100vh;
        }

        /* Desktop: show sidebar, hide topnav */
        @media (min-width: 768px) {
          .app-sidebar {
            display: flex;
          }

          .app-topnav {
            display: none;
          }

          .app-main {
            margin-left: 220px;
            padding-top: 1.5rem;
          }
        }
      `}</style>
    </div>
  );
}

function PageContent({ page, monthKey }) {
  switch (page) {
    case 'dashboard':
      return <Dashboard monthKey={monthKey} />;
    case 'month':
      return <MonthView monthKey={monthKey} />;
    case 'annual':
      return <AnnualSummary monthKey={monthKey} />;
    case 'settings':
      return <Settings monthKey={monthKey} />;
    case 'transfers':
      return <TransferLog monthKey={monthKey} />;
    case 'networth':
      return <NetWorth monthKey={monthKey} />;
    default:
      return <Dashboard monthKey={monthKey} />;
  }
}

function MonthSelector({ monthKey, onMonthChange }) {
  const currentIndex = Math.max(0, ALL_MONTH_KEYS.indexOf(monthKey));
  const canGoPrev = currentIndex > 0;
  const canGoNext = currentIndex < ALL_MONTH_KEYS.length - 1;

  return (
    <div className="month-selector-wrap">
      <div className="month-selector">
        <button
          type="button"
          onClick={() => canGoPrev && onMonthChange(ALL_MONTH_KEYS[currentIndex - 1])}
          disabled={!canGoPrev}
          className="month-btn"
          aria-label="Previous month"
        >
          ‹
        </button>
        <div className="month-label">
          {MONTH_NAMES[currentIndex]} {monthKey.slice(0, 4)}
        </div>
        <button
          type="button"
          onClick={() => canGoNext && onMonthChange(ALL_MONTH_KEYS[currentIndex + 1])}
          disabled={!canGoNext}
          className="month-btn"
          aria-label="Next month"
        >
          ›
        </button>
      </div>

      <style>{`
        .month-selector-wrap {
          position: fixed;
          bottom: 1.5rem;
          left: 0;
          right: 0;
          z-index: 100;
          padding: 0 1rem;
          pointer-events: none;
        }

        .month-selector {
          max-width: 300px;
          margin: 0 auto;
          display: grid;
          grid-template-columns: 40px 1fr 40px;
          gap: 0.5rem;
          align-items: center;
          background: rgba(26, 32, 39, 0.95);
          backdrop-filter: blur(20px);
          -webkit-backdrop-filter: blur(20px);
          border: 1px solid var(--color-border);
          border-radius: var(--radius-pill);
          padding: 0.4rem;
          box-shadow: var(--shadow-md);
          pointer-events: auto;
        }

        .month-btn {
          height: 36px;
          width: 36px;
          border-radius: 50%;
          border: 1px solid var(--color-border);
          background: var(--color-surface-elevated);
          color: var(--color-primary);
          font-size: 1.25rem;
          font-weight: 600;
          display: flex;
          align-items: center;
          justify-content: center;
          transition: all var(--transition);
        }

        .month-btn:disabled {
          opacity: 0.3;
          cursor: not-allowed;
          color: var(--color-text-muted);
        }

        .month-btn:not(:disabled):hover {
          background: var(--color-primary-muted);
          border-color: var(--color-primary);
        }

        .month-label {
          text-align: center;
          font-weight: 600;
          font-size: 0.75rem;
          color: var(--color-text);
          text-transform: uppercase;
          letter-spacing: 0.1em;
        }

        @media (min-width: 768px) {
          .month-selector-wrap {
            left: 220px;
          }
        }
      `}</style>
    </div>
  );
}

function AppLoading() {
  return (
    <div
      style={{
        minHeight: '100vh',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        background: 'var(--color-bg)',
        flexDirection: 'column',
        gap: '1.5rem',
      }}
    >
      <div
        style={{
          width: 44,
          height: 44,
          border: '3px solid var(--color-border)',
          borderTopColor: 'var(--color-primary)',
          borderRadius: '50%',
          animation: 'spin 0.8s linear infinite',
        }}
      />
      <style>{'@keyframes spin { to { transform: rotate(360deg); } }'}</style>
      <p style={{ color: 'var(--color-text-secondary)', fontSize: '0.85rem', fontWeight: 500 }}>Loading...</p>
    </div>
  );
}
