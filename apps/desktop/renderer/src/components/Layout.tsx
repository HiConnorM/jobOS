import type { ReactNode } from 'react';
import { Spinner } from '@jobos/ui';

/** Standard screen chrome: a sticky header over a scrolling body. */
export function ScreenLayout({
  title,
  subtitle,
  actions,
  children,
  toolbar,
  scroll = true,
}: {
  title: string;
  subtitle?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  toolbar?: ReactNode;
  scroll?: boolean;
}) {
  return (
    <>
      <header
        style={
          {
            flexShrink: 0,
            display: 'flex',
            alignItems: 'center',
            gap: 'var(--space-4)',
            minHeight: 'var(--header-height)',
            padding: '0 var(--space-6)',
            borderBottom: '1px solid var(--border-subtle)',
            background: 'var(--bg-base)',
            // Room for the macOS window controls when the title bar is hidden.
            WebkitAppRegion: 'drag',
          } as React.CSSProperties
        }
      >
        <div style={{ minWidth: 0, flex: 1 }}>
          <h1 style={{ fontSize: 'var(--text-base)', fontWeight: 600, letterSpacing: -0.1 }}>
            {title}
          </h1>
          {subtitle ? (
            <div
              style={{ fontSize: 'var(--text-2xs)', color: 'var(--text-tertiary)', marginTop: 1 }}
            >
              {subtitle}
            </div>
          ) : null}
        </div>
        {actions ? (
          <div
            style={
              {
                display: 'flex',
                gap: 'var(--space-2)',
                WebkitAppRegion: 'no-drag',
              } as React.CSSProperties
            }
          >
            {actions}
          </div>
        ) : null}
      </header>

      {toolbar ? (
        <div
          style={{
            flexShrink: 0,
            padding: 'var(--space-3) var(--space-6)',
            borderBottom: '1px solid var(--border-subtle)',
            background: 'var(--bg-base)',
          }}
        >
          {toolbar}
        </div>
      ) : null}

      <div
        style={{
          flex: 1,
          minHeight: 0,
          overflowY: scroll ? 'auto' : 'hidden',
          display: scroll ? 'block' : 'flex',
        }}
      >
        {children}
      </div>
    </>
  );
}

export function LoadingBlock({ label = 'Loading…' }: { label?: string }) {
  return (
    <div
      style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 'var(--space-3)',
        padding: 'var(--space-12)',
        color: 'var(--text-tertiary)',
        fontSize: 'var(--text-sm)',
      }}
    >
      <Spinner size={14} />
      {label}
    </div>
  );
}

export function ErrorBlock({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        gap: 'var(--space-3)',
        padding: 'var(--space-10)',
        textAlign: 'center',
      }}
    >
      <div style={{ color: 'var(--danger)', fontSize: 'var(--text-sm)', fontWeight: 550 }}>
        Something went wrong
      </div>
      <div
        style={{
          color: 'var(--text-tertiary)',
          fontSize: 'var(--text-sm)',
          maxWidth: 520,
          lineHeight: 1.6,
        }}
      >
        {message}
      </div>
      {onRetry ? (
        <button
          type="button"
          onClick={onRetry}
          style={{
            marginTop: 4,
            padding: '5px 11px',
            fontSize: 'var(--text-sm)',
            background: 'var(--bg-raised)',
            color: 'var(--text-primary)',
            border: '1px solid var(--border-default)',
            borderRadius: 'var(--radius-md)',
            cursor: 'pointer',
          }}
        >
          Try again
        </button>
      ) : null}
    </div>
  );
}

export function Page({ children, width = 1180 }: { children: ReactNode; width?: number }) {
  return (
    <div style={{ padding: 'var(--space-6)', maxWidth: width, margin: '0 auto' }}>{children}</div>
  );
}
