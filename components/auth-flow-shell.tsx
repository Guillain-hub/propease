import Link from "next/link";

export function AuthFlowShell({ children }: { children: React.ReactNode }) {
  return (
    <div className="auth-flow-layout">
      <aside className="auth-flow-brand-panel">
        <Link href="/" className="auth-flow-brand" aria-label="PropEase home">
          <span className="auth-flow-brand-mark">P.</span>
          <span>PropEase</span>
        </Link>
        <div className="auth-flow-brand-content">
          <span className="auth-flow-kicker">PROPERTY OPERATIONS, MADE CLEAR</span>
          <h1>Property management, built for clarity.</h1>
          <p>
            Keep properties, tenants, rent records and maintenance in one
            thoughtfully connected workspace.
          </p>
          <div className="auth-flow-preview">
            <div className="auth-flow-preview-heading">
              <span>Sample workspace</span>
              <span className="auth-flow-preview-status">Live overview</span>
            </div>
            <div className="auth-flow-preview-metrics">
              <div>
                <span>Occupancy</span>
                <strong>Portfolio insights</strong>
              </div>
              <div>
                <span>Currency</span>
                <strong>RWF · USD</strong>
              </div>
              <div>
                <span>Access control</span>
                <strong>3 roles, kept separate</strong>
              </div>
            </div>
            <div className="auth-flow-preview-foot">
              <span className="auth-flow-preview-dot" />
              Built for landlords and property teams
            </div>
          </div>
        </div>
        <p className="auth-flow-brand-note">PropEase · Kigali, Rwanda</p>
      </aside>
      <section className="auth-flow-canvas">
        <header className="auth-flow-mobile-header">
          <Link href="/" className="auth-flow-brand" aria-label="PropEase home">
            <span className="auth-flow-brand-mark">P.</span>
            <span>PropEase</span>
          </Link>
        </header>
        <div className="auth-flow-canvas-content">{children}</div>
      </section>
    </div>
  );
}
