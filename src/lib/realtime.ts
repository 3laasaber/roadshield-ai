import type { SupabaseClient } from '@supabase/supabase-js';

/**
 * Safe wrapper around Supabase Realtime postgres_changes.
 *
 * Fixes the iOS crash "cannot add postgres_changes callbacks for realtime:<topic> after subscribe()":
 *  - every subscription uses a UNIQUE topic, so a fast remount/retry/navigation can never get back a
 *    channel that is still subscribed (or still being removed asynchronously);
 *  - all `.on()` callbacks are registered strictly before `.subscribe()`;
 *  - setup/teardown errors are caught and never propagate to React (realtime is best-effort);
 *  - if the channel errors, times out or closes, we fall back to polling `onChange` (a refetch);
 *  - the returned cleanup is idempotent and also cancels late status callbacks / timers.
 */
export type RealtimeOptions = {
  /** Logical name, e.g. `hazard:<id>`. A unique suffix is appended per subscription. */
  name: string;
  table: string;
  filter?: string;
  event?: 'INSERT' | 'UPDATE' | 'DELETE' | '*';
  /** Called on a realtime event AND on every fallback poll tick: should refetch/invalidate. */
  onChange: () => void;
  /** Fallback fetch interval when realtime is unavailable (ms). */
  fallbackMs?: number;
};

let seq = 0;

export function subscribeToTable(client: SupabaseClient, opts: RealtimeOptions): () => void {
  const { name, table, filter, event = '*', onChange, fallbackMs = 15000 } = opts;
  let disposed = false;
  let poll: ReturnType<typeof setInterval> | null = null;
  let channel: ReturnType<SupabaseClient['channel']> | null = null;

  const safeChange = () => {
    if (disposed) return;
    try {
      onChange();
    } catch {
      /* never let a refetch error crash the screen */
    }
  };
  const startFallback = () => {
    if (disposed || poll) return;
    poll = setInterval(safeChange, fallbackMs);
  };
  const stopFallback = () => {
    if (poll) clearInterval(poll);
    poll = null;
  };

  try {
    seq += 1;
    const topic = `${name}:${seq}`;
    const config: Record<string, string> = { event, schema: 'public', table };
    if (filter) config.filter = filter;
    // Callbacks are registered BEFORE subscribe(); the channel object is brand new (unique topic).
    channel = client
      .channel(topic)
      .on('postgres_changes' as never, config as never, safeChange as never)
      .subscribe((status: string) => {
        if (disposed) return;
        if (status === 'SUBSCRIBED') {
          stopFallback();
        } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
          startFallback();
          safeChange(); // catch up on anything missed while disconnected
        }
      });
  } catch {
    channel = null;
    startFallback();
  }

  return () => {
    if (disposed) return;
    disposed = true;
    stopFallback();
    const ch = channel;
    channel = null;
    if (!ch) return;
    try {
      void Promise.resolve(client.removeChannel(ch)).catch(() => undefined);
    } catch {
      /* ignore teardown failures */
    }
  };
}
