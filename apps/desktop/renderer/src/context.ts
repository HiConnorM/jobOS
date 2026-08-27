import { createContext, useContext } from 'react';
import type { AppSettings, ScanProgressEvent } from '@jobos/shared';
import type { BadgeTone } from '@jobos/ui';
import type { ScreenId } from './components/Sidebar.js';

export interface AppContextValue {
  settings: AppSettings | null;
  updateSettings: (patch: Partial<AppSettings>) => Promise<AppSettings>;
  toast: (text: string, tone?: BadgeTone) => void;
  /** Bump to make every screen refetch — used after scans and mutations. */
  refreshData: () => void;
  dataVersion: number;
  scanProgress: ScanProgressEvent | null;
  navigate: (screen: ScreenId) => void;
  openJob: (id: number) => void;
  focusedJobId: number | null;
  clearFocusedJob: () => void;
}

export const AppContext = createContext<AppContextValue | null>(null);

export function useApp(): AppContextValue {
  const value = useContext(AppContext);
  if (!value) throw new Error('useApp must be used inside the App provider');
  return value;
}
