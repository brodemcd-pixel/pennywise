import React from 'react';

export default class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false };
  }

  static getDerivedStateFromError() {
    return { hasError: true };
  }

  componentDidCatch(error, info) {
    console.error('Uncaught app error:', error, info);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div style={{
          minHeight: '100vh',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          background: 'var(--color-bg)',
          padding: '2rem',
        }}>
          <div style={{
            maxWidth: 460,
            width: '100%',
            background: 'rgba(255,255,255,0.92)',
            border: '1px solid rgba(232,227,221,0.9)',
            borderRadius: 24,
            padding: '1.75rem',
            boxShadow: '0 20px 40px -28px rgba(74,68,65,0.35)',
          }}>
            <h1 style={{ margin: 0, fontSize: '1.4rem', color: 'var(--color-text)' }}>Something went wrong</h1>
            <p style={{ margin: '0.85rem 0 1.25rem', color: 'var(--color-text-secondary)', lineHeight: 1.5 }}>
              The app hit an unexpected error. Your data should still be safe, and a reload usually gets things back on track.
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              style={{
                border: 'none',
                borderRadius: 999,
                background: 'var(--color-primary)',
                color: 'white',
                padding: '0.8rem 1.1rem',
                fontWeight: 700,
                cursor: 'pointer',
              }}
            >
              Reload app
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
