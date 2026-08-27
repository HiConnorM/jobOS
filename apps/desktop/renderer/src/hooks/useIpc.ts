import { useCallback, useEffect, useRef, useState } from 'react';
import type { IpcChannel, IpcContract, IpcEventName, IpcEvents } from '@jobos/shared';
import { invoke, onEvent } from '../ipc.js';

export interface QueryState<T> {
  data: T | null;
  loading: boolean;
  error: string | null;
  refetch: () => void;
}

/**
 * Fetch from the main process, with an explicit `version` you bump to refetch.
 *
 * Results are applied only if the component is still mounted and the request is
 * still the newest one — without that, a fast filter change can let a slow
 * earlier response overwrite a newer result.
 */
export function useQuery<K extends IpcChannel>(
  channel: K,
  params: IpcContract[K]['params'],
  options: { enabled?: boolean; deps?: unknown[] } = {},
): QueryState<IpcContract[K]['result']> {
  const { enabled = true } = options;
  const [data, setData] = useState<IpcContract[K]['result'] | null>(null);
  const [loading, setLoading] = useState(enabled);
  const [error, setError] = useState<string | null>(null);
  const [nonce, setNonce] = useState(0);

  const requestId = useRef(0);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const serialized = JSON.stringify(params ?? null);
  // `deps` is folded into the effect's dependency array so a change to, say,
  // `dataVersion` actually triggers a refetch. Serialising keeps the array
  // length stable, which React requires.
  const serializedDeps = JSON.stringify(options.deps ?? []);

  useEffect(() => {
    if (!enabled) {
      setLoading(false);
      return;
    }

    const id = ++requestId.current;
    setLoading(true);
    setError(null);

    const parsed =
      serialized === 'null' ? undefined : (JSON.parse(serialized) as IpcContract[K]['params']);

    void (async () => {
      try {
        const result = await invoke(channel, ...([parsed] as never));
        if (!mounted.current || id !== requestId.current) return;
        setData(result);
        setError(null);
      } catch (err) {
        if (!mounted.current || id !== requestId.current) return;
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        if (mounted.current && id === requestId.current) setLoading(false);
      }
    })();
  }, [channel, serialized, enabled, nonce, serializedDeps]);

  const refetch = useCallback(() => setNonce((n) => n + 1), []);

  return { data, loading, error, refetch };
}

export interface MutationState {
  run: (...args: unknown[]) => Promise<unknown>;
  pending: boolean;
  error: string | null;
}

/** Invoke a channel on demand, tracking pending state and the last error. */
export function useMutation<K extends IpcChannel>(
  channel: K,
): {
  mutate: (params: IpcContract[K]['params']) => Promise<IpcContract[K]['result']>;
  pending: boolean;
  error: string | null;
} {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const mutate = useCallback(
    async (params: IpcContract[K]['params']) => {
      setPending(true);
      setError(null);
      try {
        return await invoke(channel, ...([params] as never));
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        setError(message);
        throw err;
      } finally {
        setPending(false);
      }
    },
    [channel],
  );

  return { mutate, pending, error };
}

/** Subscribe to a main-process event for the lifetime of the component. */
export function useIpcEvent<E extends IpcEventName>(
  event: E,
  listener: (payload: IpcEvents[E]) => void,
): void {
  const ref = useRef(listener);
  ref.current = listener;

  useEffect(() => {
    return onEvent(event, (payload) => ref.current(payload));
  }, [event]);
}

/** Delay a fast-changing value — used for the search box. */
export function useDebounced<T>(value: T, delayMs = 220): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delayMs);
    return () => clearTimeout(timer);
  }, [value, delayMs]);
  return debounced;
}
