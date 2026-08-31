import type { ScanProgressEvent } from '@jobos/shared';
import { Spinner } from '@jobos/ui';
import { platform } from '../ipc.js';

export type ScreenId =
  | 'today'
  | 'dashboard'
  | 'discover'
  | 'applications'
  | 'sources'
  | 'resumes'
  | 'analytics'
  | 'settings'
  | 'diagnostics';

interface NavItem {
  id: ScreenId;
  label: string;
  icon: string;
  shortcut?: string;
}

const PRIMARY: NavItem[] = [
  { id: 'today', label: 'Today', icon: '★', shortcut: '1' },
  { id: 'dashboard', label: 'Dashboard', icon: '◈', shortcut: '2' },
  { id: 'discover', label: 'Discover', icon: '⌕', shortcut: '3' },
  { id: 'applications', label: 'Applications', icon: '▤', shortcut: '4' },
  { id: 'sources', label: 'Sources', icon: '⬡', shortcut: '5' },
  { id: 'resumes', label: 'Resumes', icon: '❑', shortcut: '6' },
  { id: 'analytics', label: 'Analytics', icon: '◧', shortcut: '7' },
];

const SECONDARY: NavItem[] = [
  { id: 'settings', label: 'Settings', icon: '⚙', shortcut: '8' },
  { id: 'diagnostics', label: 'Diagnostics', icon: '◍' },
];

export function Sidebar({
  current,
  onNavigate,
  scanProgress,
}: {
  current: ScreenId;
  onNavigate: (screen: ScreenId) => void;
  scanProgress: ScanProgressEvent | null;
}) {
  const isMac = platform() === 'darwin';

  return (
    <nav
      aria-label="Primary"
      style={{
        width: 'var(--sidebar-width)',
        flexShrink: 0,
        display: 'flex',
        flexDirection: 'column',
        background: 'var(--bg-sunken)',
        borderRight: '1px solid var(--border-subtle)',
        // Leave room for the macOS traffic lights under the hidden title bar.
        paddingTop: isMac ? 38 : 'var(--space-4)',
      }}
    >
      <div style={{ padding: '0 var(--space-4) var(--space-4)' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-2)' }}>
          <div
            aria-hidden
            style={{
              width: 20,
              height: 20,
              borderRadius: 5,
              background: 'linear-gradient(135deg, var(--accent), #8b5cf6)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              fontSize: 11,
              fontWeight: 700,
              color: '#fff',
            }}
          >
            J
          </div>
          <span style={{ fontSize: 'var(--text-base)', fontWeight: 650, letterSpacing: -0.2 }}>
            JobOS
          </span>
        </div>
      </div>

      <div style={{ flex: 1, overflowY: 'auto', padding: '0 var(--space-2)' }}>
        {PRIMARY.map((item) => (
          <NavButton
            key={item.id}
            item={item}
            active={current === item.id}
            onClick={() => onNavigate(item.id)}
          />
        ))}
        <div
          style={{
            height: 1,
            background: 'var(--border-subtle)',
            margin: 'var(--space-3) var(--space-2)',
          }}
        />
        {SECONDARY.map((item) => (
          <NavButton
            key={item.id}
            item={item}
            active={current === item.id}
            onClick={() => onNavigate(item.id)}
          />
        ))}
      </div>

      {scanProgress ? <ScanIndicator progress={scanProgress} /> : null}

      <div
        style={{
          padding: 'var(--space-3) var(--space-4)',
          borderTop: '1px solid var(--border-subtle)',
          fontSize: 'var(--text-2xs)',
          color: 'var(--text-tertiary)',
          display: 'flex',
          justifyContent: 'space-between',
        }}
      >
        <span>Local only</span>
        <span style={{ fontFamily: 'var(--font-mono)' }}>{isMac ? '⌘K' : 'Ctrl K'}</span>
      </div>
    </nav>
  );
}

function NavButton({
  item,
  active,
  onClick,
}: {
  item: NavItem;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-current={active ? 'page' : undefined}
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: 'var(--space-3)',
        width: '100%',
        padding: '5px var(--space-3)',
        marginBottom: 1,
        fontSize: 'var(--text-sm)',
        fontWeight: active ? 550 : 450,
        color: active ? 'var(--text-primary)' : 'var(--text-secondary)',
        background: active ? 'var(--bg-active)' : 'transparent',
        border: 'none',
        borderRadius: 'var(--radius-md)',
        cursor: 'pointer',
        textAlign: 'left',
        transition: 'background var(--transition)',
      }}
      onMouseEnter={(e) => {
        if (!active) e.currentTarget.style.background = 'var(--bg-hover)';
      }}
      onMouseLeave={(e) => {
        if (!active) e.currentTarget.style.background = 'transparent';
      }}
    >
      <span
        aria-hidden
        style={{ width: 14, textAlign: 'center', opacity: active ? 1 : 0.7, fontSize: 12 }}
      >
        {item.icon}
      </span>
      <span style={{ flex: 1 }}>{item.label}</span>
    </button>
  );
}

function ScanIndicator({ progress }: { progress: ScanProgressEvent }) {
  const percent = progress.total > 0 ? Math.round((progress.completed / progress.total) * 100) : 0;
  const label =
    progress.phase === 'scoring'
      ? 'Scoring matches…'
      : progress.phase === 'finalizing'
        ? 'Finishing up…'
        : (progress.currentSource ?? 'Starting scan…');

  return (
    <div
      style={{
        padding: 'var(--space-3) var(--space-4)',
        borderTop: '1px solid var(--border-subtle)',
      }}
    >
      <div
        style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-2)', marginBottom: 6 }}
      >
        <Spinner size={10} />
        <span
          style={{ fontSize: 'var(--text-2xs)', color: 'var(--text-secondary)', fontWeight: 500 }}
        >
          Scanning
        </span>
        <span
          style={{
            marginLeft: 'auto',
            fontSize: 'var(--text-2xs)',
            color: 'var(--text-tertiary)',
            fontFamily: 'var(--font-mono)',
          }}
        >
          {progress.completed}/{progress.total}
        </span>
      </div>
      <div
        style={{
          height: 3,
          background: 'var(--bg-base)',
          borderRadius: 'var(--radius-full)',
          overflow: 'hidden',
        }}
      >
        <div
          style={{
            height: '100%',
            width: `${percent}%`,
            background: 'var(--accent)',
            transition: 'width 200ms ease',
          }}
        />
      </div>
      <div
        style={{
          marginTop: 5,
          fontSize: 'var(--text-2xs)',
          color: 'var(--text-tertiary)',
          whiteSpace: 'nowrap',
          overflow: 'hidden',
          textOverflow: 'ellipsis',
        }}
        title={label}
      >
        {label}
      </div>
    </div>
  );
}
