import { useEffect, useMemo, useRef, useState } from 'react';
import { invoke } from '../ipc.js';
import { useApp } from '../context.js';
import type { ScreenId } from './Sidebar.js';

interface Command {
  id: string;
  label: string;
  hint?: string;
  run: () => void | Promise<void>;
}

/**
 * ⌘K palette.
 *
 * Kept to navigation and the handful of actions worth reaching without the
 * mouse. It is not a search box for jobs — Discover already has one, and
 * duplicating it here would split the mental model.
 */
export function CommandPalette({
  open,
  onClose,
  onNavigate,
}: {
  open: boolean;
  onClose: () => void;
  onNavigate: (screen: ScreenId) => void;
}) {
  const { toast, refreshData, settings, updateSettings } = useApp();
  const [query, setQuery] = useState('');
  const [index, setIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  const commands = useMemo<Command[]>(() => {
    const nav = (id: ScreenId, label: string): Command => ({
      id: `nav-${id}`,
      label: `Go to ${label}`,
      hint: 'Navigate',
      run: () => onNavigate(id),
    });

    return [
      nav('dashboard', 'Dashboard'),
      nav('discover', 'Discover'),
      nav('applications', 'Applications'),
      nav('today', 'Today'),
      nav('sources', 'Sources'),
      nav('resumes', 'Resumes'),
      nav('analytics', 'Analytics'),
      nav('settings', 'Settings'),
      nav('diagnostics', 'Diagnostics'),
      {
        id: 'scan',
        label: 'Scan now',
        hint: 'Fetch new jobs from every enabled source',
        run: async () => {
          onClose();
          toast('Scan started');
          try {
            await invoke('scan:run', {});
          } catch (err) {
            toast(err instanceof Error ? err.message : 'Scan failed', 'danger');
          }
        },
      },
      {
        id: 'rescore',
        label: 'Re-score all jobs',
        hint: 'Apply the current profile and weights to every stored job',
        run: async () => {
          onClose();
          const result = await invoke('jobs:rescoreAll');
          refreshData();
          toast(`Re-scored ${result.scored} jobs`, 'success');
        },
      },
      {
        id: 'theme',
        label: `Switch to ${settings?.theme === 'dark' ? 'light' : 'dark'} theme`,
        hint: 'Appearance',
        run: async () => {
          onClose();
          await updateSettings({ theme: settings?.theme === 'dark' ? 'light' : 'dark' });
        },
      },
      {
        id: 'export-jobs',
        label: 'Export jobs to CSV',
        hint: 'Save a local file',
        run: async () => {
          onClose();
          const result = await invoke('export:jobsCsv');
          if (result) toast(`Exported ${result.rows} jobs`, 'success');
        },
      },
      {
        id: 'export-applications',
        label: 'Export applications to CSV',
        hint: 'Save a local file',
        run: async () => {
          onClose();
          const result = await invoke('export:applicationsCsv');
          if (result) toast(`Exported ${result.rows} applications`, 'success');
        },
      },
      {
        id: 'backup',
        label: 'Back up the database',
        hint: 'Save a copy of your local data',
        run: async () => {
          onClose();
          const result = await invoke('export:database');
          if (result) toast('Backup saved', 'success');
        },
      },
    ];
  }, [onNavigate, onClose, toast, refreshData, settings, updateSettings]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return commands;
    return commands.filter(
      (c) => c.label.toLowerCase().includes(q) || c.hint?.toLowerCase().includes(q),
    );
  }, [commands, query]);

  useEffect(() => {
    if (open) {
      setQuery('');
      setIndex(0);
      // Focus after paint so the input exists.
      requestAnimationFrame(() => inputRef.current?.focus());
    }
  }, [open]);

  useEffect(() => setIndex(0), [query]);

  if (!open) return null;

  const runAt = (position: number): void => {
    const command = filtered[position];
    if (!command) return;
    void command.run();
    if (command.id.startsWith('nav-')) onClose();
  };

  return (
    <div
      role="presentation"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      style={{
        position: 'fixed',
        inset: 0,
        background: 'rgba(0,0,0,0.5)',
        zIndex: 950,
        display: 'flex',
        alignItems: 'flex-start',
        justifyContent: 'center',
        paddingTop: '14vh',
        backdropFilter: 'blur(2px)',
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Command palette"
        style={{
          width: 560,
          maxWidth: '90vw',
          background: 'var(--bg-overlay)',
          border: '1px solid var(--border-default)',
          borderRadius: 'var(--radius-xl)',
          boxShadow: 'var(--shadow-lg)',
          overflow: 'hidden',
          animation: 'jobos-scale-in 130ms cubic-bezier(0.16, 1, 0.3, 1)',
        }}
      >
        <input
          ref={inputRef}
          value={query}
          placeholder="Type a command…"
          aria-label="Command"
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.preventDefault();
              onClose();
            } else if (e.key === 'ArrowDown') {
              e.preventDefault();
              setIndex((i) => Math.min(i + 1, filtered.length - 1));
            } else if (e.key === 'ArrowUp') {
              e.preventDefault();
              setIndex((i) => Math.max(i - 1, 0));
            } else if (e.key === 'Enter') {
              e.preventDefault();
              runAt(index);
            }
          }}
          style={{
            width: '100%',
            padding: 'var(--space-4) var(--space-5)',
            fontSize: 'var(--text-md)',
            background: 'transparent',
            border: 'none',
            borderBottom: '1px solid var(--border-subtle)',
            outline: 'none',
            color: 'var(--text-primary)',
          }}
        />
        <div style={{ maxHeight: 340, overflowY: 'auto', padding: 'var(--space-2)' }}>
          {filtered.length === 0 ? (
            <div
              style={{
                padding: 'var(--space-5)',
                textAlign: 'center',
                color: 'var(--text-tertiary)',
                fontSize: 'var(--text-sm)',
              }}
            >
              No matching commands
            </div>
          ) : (
            filtered.map((command, position) => (
              <button
                key={command.id}
                type="button"
                onMouseEnter={() => setIndex(position)}
                onClick={() => runAt(position)}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 'var(--space-3)',
                  width: '100%',
                  padding: '7px var(--space-3)',
                  border: 'none',
                  borderRadius: 'var(--radius-md)',
                  background: position === index ? 'var(--bg-active)' : 'transparent',
                  color: 'var(--text-primary)',
                  fontSize: 'var(--text-sm)',
                  cursor: 'pointer',
                  textAlign: 'left',
                }}
              >
                <span style={{ flex: 1 }}>{command.label}</span>
                {command.hint ? (
                  <span style={{ fontSize: 'var(--text-2xs)', color: 'var(--text-tertiary)' }}>
                    {command.hint}
                  </span>
                ) : null}
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
