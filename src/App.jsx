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

function AppShell({ page, onNavigate, monthKey, onMonthChange, children }) {
  return (
    <div
      style={{
        minHeight: '100vh',
        display: 'flex',
        flexDirection: 'column',
        background:
          'radial-gradient(circle at top right, rgba(201,169,166,0.18), transparent 28%), linear-gradient(180deg, #faf8f5 0%, #f4efe8 100%)',
      }}
    >
      <TopNav page={page} onNavigate={onNavigate} />
      <main style={{ flex: 1, paddingTop: '5.25rem', paddingBottom: '8.6rem' }}>
        {children}
      </main>
      <MonthSelector monthKey={monthKey} onMonthChange={onMonthChange} />
    </div>
  );
}

function TopNav({ page, onNavigate }) {
  const items = [
    { id: 'dashboard', label: 'Home' },
    { id: 'month', label: 'Month' },
    { id: 'transfers', label: 'Transfer' },
    { id: 'annual', label: 'Review' },
    { id: 'networth', label: 'Worth' },
    { id: 'settings', label: 'Settings' },
  ];

  return (
    <nav
      style={{
        position: 'fixed',
        top: 10,
        left: 12,
        right: 12,
        maxWidth: 760,
        margin: '0 auto',
        border: '1px solid rgba(232,227,221,0.9)',
        background: 'rgba(255,255,255,0.8)',
        backdropFilter: 'blur(18px)',
        WebkitBackdropFilter: 'blur(18px)',
        borderRadius: 28,
        boxShadow: '0 18px 40px -24px rgba(74,68,65,0.35)',
        display: 'grid',
        gridTemplateColumns: 'repeat(6, 1fr)',
        zIndex: 120,
        padding: '0.45rem 0.4rem',
      }}
    >
      {items.map((item) => (
        <button
          key={item.id}
          onClick={() => onNavigate(item.id)}
          style={{
            border: 'none',
            background: page === item.id ? 'rgba(201,169,166,0.22)' : 'transparent',
            borderRadius: 18,
            padding: '0.8rem 0.35rem',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            cursor: 'pointer',
            color: page === item.id ? 'var(--color-primary-dark)' : 'var(--color-text-secondary)',
            fontWeight: page === item.id ? 700 : 600,
            letterSpacing: '0.02em',
            fontSize: '0.76rem',
            textTransform: 'uppercase',
            transition: 'background 0.2s ease, color 0.2s ease, transform 0.2s ease',
          }}
        >
          {item.label}
        </button>
      ))}
    </nav>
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
    <div
      style={{
        position: 'fixed',
        left: 0,
        right: 0,
        zIndex: 100,
        bottom: '6.25rem',
        padding: '0 1rem',
      }}
    >
      <div
        style={{
          maxWidth: 360,
          margin: '0 auto',
          display: 'grid',
          gridTemplateColumns: '46px 1fr 46px',
          gap: '0.75rem',
          alignItems: 'center',
          background: 'rgba(255,255,255,0.78)',
          backdropFilter: 'blur(18px)',
          WebkitBackdropFilter: 'blur(18px)',
          border: '1px solid rgba(232,227,221,0.88)',
          borderRadius: 999,
          boxShadow: '0 10px 28px -20px rgba(74,68,65,0.3)',
          padding: '0.5rem',
        }}
      >
        <button
          type="button"
          onClick={() => canGoPrev && onMonthChange(ALL_MONTH_KEYS[currentIndex - 1])}
          disabled={!canGoPrev}
          style={monthNavButtonStyle(!canGoPrev)}
          aria-label="Previous month"
        >
          {'<'}
        </button>
        <div
          style={{
            textAlign: 'center',
            fontWeight: 700,
            color: 'var(--color-text)',
            whiteSpace: 'nowrap',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            textTransform: 'uppercase',
            letterSpacing: '0.12em',
            fontSize: '0.72rem',
          }}
        >
          {MONTH_NAMES[currentIndex]} {monthKey.slice(0, 4)}
        </div>
        <button
          type="button"
          onClick={() => canGoNext && onMonthChange(ALL_MONTH_KEYS[currentIndex + 1])}
          disabled={!canGoNext}
          style={monthNavButtonStyle(!canGoNext)}
          aria-label="Next month"
        >
          {'>'}
        </button>
      </div>
    </div>
  );
}

function monthNavButtonStyle(disabled) {
  return {
    height: 42,
    borderRadius: 999,
    border: '1px solid rgba(232,227,221,0.88)',
    background: disabled ? 'rgba(240,235,230,0.7)' : 'rgba(250,248,245,0.95)',
    color: disabled ? 'var(--color-text-secondary)' : 'var(--color-primary-dark)',
    fontSize: '1.2rem',
    fontWeight: 700,
    cursor: disabled ? 'not-allowed' : 'pointer',
    opacity: disabled ? 0.55 : 1,
  };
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
        gap: '1rem',
      }}
    >
      <div
        style={{
          width: 48,
          height: 48,
          border: '4px solid var(--color-border)',
          borderTopColor: 'var(--color-primary)',
          borderRadius: '50%',
          animation: 'spin 0.8s linear infinite',
        }}
      />
      <style>{'@keyframes spin { to { transform: rotate(360deg); } }'}</style>
      <p style={{ color: 'var(--color-text-secondary)', fontSize: '0.9rem' }}>Loading...</p>
    </div>
  );
}
