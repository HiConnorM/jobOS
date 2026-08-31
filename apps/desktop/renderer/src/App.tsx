import { useCallback, useEffect, useMemo, useState } from 'react';
import type { AppSettings, ScanProgressEvent } from '@jobos/shared';
import { Spinner, Toaster, type BadgeTone, type ToastMessage } from '@jobos/ui';
import { invoke } from './ipc.js';
import { useIpcEvent } from './hooks/useIpc.js';
import { Sidebar, type ScreenId } from './components/Sidebar.js';
import { CommandPalette } from './components/CommandPalette.js';
import { DashboardScreen } from './screens/DashboardScreen.js';
import { DiscoverScreen } from './screens/DiscoverScreen.js';
import { ApplicationsScreen } from './screens/ApplicationsScreen.js';
import { SourcesScreen } from './screens/SourcesScreen.js';
import { TodayScreen } from './screens/TodayScreen.js';
import { ResumesScreen } from './screens/ResumesScreen.js';
import { AnalyticsScreen } from './screens/AnalyticsScreen.js';
import { SettingsScreen } from './screens/SettingsScreen.js';
import { DiagnosticsScreen } from './screens/DiagnosticsScreen.js';
import { OnboardingScreen } from './screens/OnboardingScreen.js';
import { AppContext, type AppContextValue } from './context.js';

type BootState =
  | { phase: 'loading' }
  | { phase: 'error'; message: string }
  | { phase: 'onboarding' }
  | { phase: 'ready' };

export function App() {
  const [boot, setBoot] = useState<BootState>({ phase: 'loading' });
  const [screen, setScreen] = useState<ScreenId>('dashboard');
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [scanProgress, setScanProgress] = useState<ScanProgressEvent | null>(null);
  const [dataVersion, setDataVersion] = useState(0);
  const [focusedJobId, setFocusedJobId] = useState<number | null>(null);

  const toast = useCallback((text: string, tone: BadgeTone = 'info') => {
    const id = Date.now() + Math.random();
    setToasts((current) => [...current, { id, tone, text }]);
    // Errors stay longer — they usually need reading, not just noticing.
    setTimeout(
      () => setToasts((c) => c.filter((t) => t.id !== id)),
      tone === 'danger' ? 7000 : 3800,
    );
  }, []);

  const dismissToast = useCallback((id: number) => {
    setToasts((current) => current.filter((t) => t.id !== id));
  }, []);

  const refreshData = useCallback(() => setDataVersion((v) => v + 1), []);

  const bootstrap = useCallback(async () => {
    try {
      const [status, loaded] = await Promise.all([
        invoke('onboarding:status'),
        invoke('settings:get'),
      ]);
      setSettings(loaded);
      setBoot({ phase: status.complete ? 'ready' : 'onboarding' });
    } catch (err) {
      setBoot({ phase: 'error', message: err instanceof Error ? err.message : String(err) });
    }
  }, []);

  useEffect(() => {
    void bootstrap();
  }, [bootstrap]);

  // Theme is applied to the document root so CSS variables switch wholesale.
  useEffect(() => {
    if (!settings) return;
    const root = document.documentElement;
    if (settings.theme === 'system') root.removeAttribute('data-theme');
    else root.setAttribute('data-theme', settings.theme);
  }, [settings]);

  useIpcEvent('scan:progress', (event) => {
    setScanProgress(event.phase === 'done' ? null : event);
  });

  useIpcEvent('scan:finished', (summary) => {
    setScanProgress(null);
    refreshData();
    const failed = summary.sourcesFailed;
    toast(
      `Scan complete — ${summary.jobsAdded} new, ${summary.jobsUpdated} updated${failed > 0 ? `, ${failed} source${failed === 1 ? '' : 's'} failed` : ''}`,
      failed > 0 ? 'warning' : 'success',
    );
  });

  useIpcEvent('jobs:changed', () => refreshData());
  useIpcEvent('settings:changed', (updated) => setSettings(updated));

  const updateSettings = useCallback(async (patch: Partial<AppSettings>) => {
    const updated = await invoke('settings:update', patch);
    setSettings(updated);
    return updated;
  }, []);

  // Global shortcuts. Screen-local keys (J/K/A/S/X) are handled by Discover so
  // they never fire while a text field has focus.
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      const target = e.target as HTMLElement | null;
      const typing =
        target?.tagName === 'INPUT' || target?.tagName === 'TEXTAREA' || target?.isContentEditable;

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen((open) => !open);
        return;
      }
      if (typing) return;

      if ((e.metaKey || e.ctrlKey) && /^[1-7]$/.test(e.key)) {
        e.preventDefault();
        const screens: ScreenId[] = [
          'dashboard',
          'discover',
          'applications',
          'today',
          'sources',
          'resumes',
          'analytics',
          'settings',
        ];
        const next = screens[Number.parseInt(e.key, 10) - 1];
        if (next) setScreen(next);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const context = useMemo<AppContextValue>(
    () => ({
      settings,
      updateSettings,
      toast,
      refreshData,
      dataVersion,
      scanProgress,
      navigate: setScreen,
      openJob: (id: number) => {
        setFocusedJobId(id);
        setScreen('discover');
      },
      focusedJobId,
      clearFocusedJob: () => setFocusedJobId(null),
    }),
    [settings, updateSettings, toast, refreshData, dataVersion, scanProgress, focusedJobId],
  );

  if (boot.phase === 'loading') {
    return (
      <div style={centered}>
        <Spinner size={20} />
        <span style={{ color: 'var(--text-tertiary)', fontSize: 'var(--text-sm)' }}>
          Opening your local database…
        </span>
      </div>
    );
  }

  if (boot.phase === 'error') {
    return (
      <div style={{ ...centered, flexDirection: 'column', padding: 'var(--space-8)' }}>
        <div style={{ fontSize: 'var(--text-lg)', fontWeight: 600 }}>JobOS could not start</div>
        <div
          style={{
            color: 'var(--text-tertiary)',
            fontSize: 'var(--text-sm)',
            maxWidth: 520,
            textAlign: 'center',
          }}
        >
          {boot.message}
        </div>
      </div>
    );
  }

  if (boot.phase === 'onboarding') {
    return (
      <AppContext.Provider value={context}>
        <OnboardingScreen onComplete={() => void bootstrap().then(() => setScreen('discover'))} />
        <Toaster toasts={toasts} onDismiss={dismissToast} />
      </AppContext.Provider>
    );
  }

  return (
    <AppContext.Provider value={context}>
      <div
        style={{
          display: 'flex',
          height: '100vh',
          overflow: 'hidden',
          background: 'var(--bg-base)',
        }}
      >
        <Sidebar current={screen} onNavigate={setScreen} scanProgress={scanProgress} />
        <main
          style={{
            flex: 1,
            minWidth: 0,
            display: 'flex',
            flexDirection: 'column',
            overflow: 'hidden',
          }}
        >
          {renderScreen(screen)}
        </main>
      </div>
      <CommandPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        onNavigate={(next) => {
          setScreen(next);
          setPaletteOpen(false);
        }}
      />
      <Toaster toasts={toasts} onDismiss={dismissToast} />
    </AppContext.Provider>
  );
}

function renderScreen(screen: ScreenId) {
  switch (screen) {
    case 'dashboard':
      return <DashboardScreen />;
    case 'discover':
      return <DiscoverScreen />;
    case 'applications':
      return <ApplicationsScreen />;
    case 'today':
      return <TodayScreen />;
    case 'sources':
      return <SourcesScreen />;
    case 'resumes':
      return <ResumesScreen />;
    case 'analytics':
      return <AnalyticsScreen />;
    case 'settings':
      return <SettingsScreen />;
    case 'diagnostics':
      return <DiagnosticsScreen />;
  }
}

const centered: React.CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  gap: 'var(--space-3)',
  height: '100vh',
  background: 'var(--bg-base)',
};
