import { useEffect, useRef } from 'react';
import { AppState } from 'react-native';
import { supabase } from './supabase';

/**
 * Crash-safe Supabase Realtime subscriptions.
 *
 * Root cause of the iOS crash "cannot add `postgres_changes` callbacks for realtime:hazard:… after
 * `subscribe()`": `supabase.channel(topic)` RETURNS THE EXISTING CHANNEL when one with the same topic
 * is still registered, and `removeChannel()` is asynchronous. Re-opening the same screen (or a
 * re-render / StrictMode double effect) therefore got an already-joined channel and `.on()` threw
 * synchronously inside a React effect.
 *
 * Rules enforced here:
 * - every subscription uses its OWN topic (`<name>:<instance>`), so `.channel()` always returns a
 *   fresh, closed channel and every `.on()` is registered before `.subscribe()`;
 * - nothing here can throw into React: construction, status callbacks and cleanup are guarded;
 * - while the socket is not SUBSCRIBED the caller's `refetch` runs on an interval (polling
 *   fallback), once again when the channel (re)joins, and whenever the app returns to the
 *   foreground, so data stays fresh even when Realtime is unavailable;
 * - cleanup is idempotent and also runs when the auth user changes (callers key by user id).
 */
export type ChangeSpec = { event: 'INSERT' | 'UPDATE' | 'DELETE' | '*'; table: string; filter?: string; schema?: string };
export type RealtimeOptions = {
  /** Logical name, e.g. `hazard:<id>`. A unique instance suffix is added automatically. */
  name: string;
  changes: ChangeSpec[];
  /** Called for every matching change and as the fallback refresh. Must not throw (guarded anyway). */
  refetch: () => void;
  /** Polling interval while Realtime is not connected. */
  fallbackMs?: number;
};

type ClientLike = Pick<typeof supabase, 'channel' | 'removeChannel'>;
type Unsubscribe = () => void;

let seq = 0;
const nextInstance = () => `${Date.now().toString(36)}${(++seq).toString(36)}${Math.random().toString(36).slice(2, 6)}`;

const safe = (fn: () => void) => {
  try {
    fn();
  } catch (error) {
    console.warn('[realtime]', error);
  }
};

/** Imperative API (used by the hook and by tests). Never throws. */
export function subscribeRealtime(opts: RealtimeOptions, client: ClientLike = supabase): Unsubscribe {
  const fallbackMs = opts.fallbackMs ?? 30_000;
  let closed = false;
  let timer: ReturnType<typeof setInterval> | null = null;
  let channel: ReturnType<ClientLike['channel']> | null = null;

  const refetch = () => {
    if (!closed) safe(opts.refetch);
  };
  const startPolling = () => {
    if (!closed && !timer) timer = setInterval(refetch, fallbackMs);
  };
  const stopPolling = () => {
    if (timer) clearInterval(timer);
    timer = null;
  };

  try {
    const ch = client.channel(`${opts.name}:${nextInstance()}`);
    for (const c of opts.changes) {
      // Registered BEFORE subscribe(); the topic is unique, so the channel is always fresh.
      ch.on('postgres_changes' as never, { event: c.event, schema: c.schema ?? 'public', table: c.table, ...(c.filter ? { filter: c.filter } : {}) } as never, refetch as never);
    }
    channel = ch;
    ch.subscribe((status: string) => {
      if (closed) return;
      if (status === 'SUBSCRIBED') {
        stopPolling();
        refetch(); // catch up on anything missed while (re)connecting
      } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
        startPolling();
      }
    });
  } catch (error) {
    // Realtime must never take the screen down: fall back to polling.
    console.warn('[realtime] subscription failed, using polling', error);
    startPolling();
  }

  return () => {
    if (closed) return;
    closed = true;
    stopPolling();
    const ch = channel;
    channel = null;
    if (ch) {
      try {
        void Promise.resolve(client.removeChannel(ch)).catch(() => undefined);
      } catch {
        // already removed / socket gone
      }
    }
  };
}

/**
 * Hook form. `name === null` disables the subscription (e.g. signed out). The latest `refetch` is
 * always used without re-subscribing; the channel is re-created only when `name` or the change
 * filters change, and is always removed on unmount.
 */
export function useRealtime(name: string | null, changes: ChangeSpec[], refetch: () => void, fallbackMs?: number) {
  const latest = useRef(refetch);
  latest.current = refetch;
  const key = name === null ? null : `${name}|${JSON.stringify(changes)}`;

  useEffect(() => {
    if (key === null || name === null) return;
    const run = () => safe(latest.current);
    const unsubscribe = subscribeRealtime({ name, changes, refetch: run, fallbackMs });
    // Sockets are often dropped in the background on iOS: refresh when the app comes back.
    let sub: { remove: () => void } | null = null;
    try {
      sub = AppState.addEventListener('change', (state) => {
        if (state === 'active') run();
      });
    } catch {
      sub = null;
    }
    return () => {
      unsubscribe();
      safe(() => sub?.remove());
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `key` captures name + changes
  }, [key]);
}
