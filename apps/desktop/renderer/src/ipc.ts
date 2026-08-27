import type { IpcChannel, IpcContract, IpcEventName, IpcEvents, JobOsApi } from '@jobos/shared';

declare global {
  interface Window {
    jobos?: JobOsApi;
  }
}

function api(): JobOsApi {
  const bridge = window.jobos;
  if (!bridge) {
    throw new Error(
      'The JobOS bridge is unavailable. This window was not created by the desktop app.',
    );
  }
  return bridge;
}

/**
 * Typed access to the main process.
 *
 * Errors arrive as "CODE: message" because Electron flattens thrown errors
 * across IPC; the code is split back off here so callers can branch on it and
 * the UI can show the message alone.
 */
export async function invoke<K extends IpcChannel>(
  channel: K,
  ...args: IpcContract[K]['params'] extends void ? [] : [IpcContract[K]['params']]
): Promise<IpcContract[K]['result']> {
  try {
    return (await api().invoke(channel, ...args)) as IpcContract[K]['result'];
  } catch (err) {
    throw parseIpcError(err);
  }
}

export class IpcError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'IpcError';
  }
}

function parseIpcError(err: unknown): IpcError {
  const raw = err instanceof Error ? err.message : String(err);
  // Electron prefixes the original message with "Error invoking remote method".
  const cleaned = raw
    .replace(/^Error invoking remote method '[^']*':\s*/, '')
    .replace(/^JobOsError:\s*/, '');
  const match = /^([A-Z_]+):\s*(.*)$/s.exec(cleaned);
  return match ? new IpcError(match[1]!, match[2]!) : new IpcError('INTERNAL', cleaned);
}

export function onEvent<E extends IpcEventName>(
  event: E,
  listener: (payload: IpcEvents[E]) => void,
): () => void {
  return api().on(event, listener);
}

export const platform = (): NodeJS.Platform => window.jobos?.platform ?? 'darwin';
