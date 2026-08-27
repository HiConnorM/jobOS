import { contextBridge, ipcRenderer } from 'electron';
import { IPC_CHANNELS, IPC_EVENTS, type IpcChannel, type IpcEventName } from '@jobos/shared';

/**
 * The privileged bridge.
 *
 * This is the entire surface the renderer can reach. Both allowlists come from
 * the shared IPC contract, so a channel that is not in the reviewed contract
 * simply does not exist here — adding capability requires editing the contract,
 * which is the point.
 *
 * No Node API, no filesystem, no `ipcRenderer` itself is exposed.
 */
const channels = new Set<string>(IPC_CHANNELS);
const events = new Set<string>(IPC_EVENTS);

const api = {
  invoke(channel: string, params?: unknown): Promise<unknown> {
    if (!channels.has(channel)) {
      return Promise.reject(new Error(`Blocked call to unknown channel "${channel}"`));
    }
    return ipcRenderer.invoke(channel as IpcChannel, params);
  },

  on(event: string, listener: (payload: unknown) => void): () => void {
    if (!events.has(event)) {
      throw new Error(`Blocked subscription to unknown event "${event}"`);
    }
    // The raw IpcRendererEvent is not forwarded — the renderer gets the payload
    // only, with no handle back into the IPC machinery.
    const wrapped = (_e: unknown, payload: unknown): void => listener(payload);
    ipcRenderer.on(event as IpcEventName, wrapped);
    return () => ipcRenderer.removeListener(event as IpcEventName, wrapped);
  },

  platform: process.platform,
  appVersion: process.env.JOBOS_VERSION ?? '0.1.0',
};

contextBridge.exposeInMainWorld('jobos', api);
