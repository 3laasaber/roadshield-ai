import { subscribeToTable } from '@/lib/realtime';

/**
 * Fake client that reproduces the real supabase-js failure mode: channel() returns the SAME object
 * for a topic that is still registered, and .on() after subscribe() throws.
 */
function makeClient() {
  const registry = new Map<string, any>();
  const removed: string[] = [];
  const client: any = {
    channel: jest.fn((topic: string) => {
      const existing = registry.get(topic);
      if (existing) return existing;
      const ch: any = {
        topic,
        subscribed: false,
        handlers: [] as Array<() => void>,
        statusCb: null as null | ((s: string) => void),
        on(_type: string, _cfg: unknown, cb: () => void) {
          if (ch.subscribed) {
            throw new Error(`cannot add \`postgres_changes\` callbacks for realtime:${topic} after \`subscribe()\`.`);
          }
          ch.handlers.push(cb);
          return ch;
        },
        subscribe(cb: (s: string) => void) {
          ch.subscribed = true;
          ch.statusCb = cb;
          return ch;
        },
      };
      registry.set(topic, ch);
      return ch;
    }),
    // Real removeChannel is async: the topic stays registered until it resolves.
    removeChannel: jest.fn(async (ch: any) => {
      removed.push(ch.topic);
      await Promise.resolve();
      registry.delete(ch.topic);
      return 'ok';
    }),
  };
  return { client, registry, removed };
}

const opts = (onChange: () => void) => ({ name: 'hazard:abc', table: 'status_history', filter: 'hazard_id=eq.abc', onChange });

describe('subscribeToTable', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('registers callbacks before subscribe and delivers events', () => {
    const { client, registry } = makeClient();
    const onChange = jest.fn();
    subscribeToTable(client, opts(onChange));
    const ch = [...registry.values()][0];
    expect(ch.subscribed).toBe(true);
    ch.handlers[0]();
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it('does not crash on rapid remount (navigation) before the old channel is removed', () => {
    const { client } = makeClient();
    const a = subscribeToTable(client, opts(jest.fn()));
    a(); // removeChannel still pending
    expect(() => subscribeToTable(client, opts(jest.fn()))).not.toThrow();
  });

  it('does not crash on retry/double-mount with the same name (StrictMode, re-render)', () => {
    const { client, registry } = makeClient();
    expect(() => {
      subscribeToTable(client, opts(jest.fn()));
      subscribeToTable(client, opts(jest.fn()));
    }).not.toThrow();
    expect(registry.size).toBe(2);
  });

  it('cleanup is idempotent and removes the channel exactly once', () => {
    const { client, removed } = makeClient();
    const stop = subscribeToTable(client, opts(jest.fn()));
    stop();
    stop();
    expect(removed).toHaveLength(1);
  });

  it('falls back to polling on CHANNEL_ERROR / reconnect failure, and stops on SUBSCRIBED', () => {
    const { client, registry } = makeClient();
    const onChange = jest.fn();
    subscribeToTable(client, { ...opts(onChange), fallbackMs: 1000 });
    const ch = [...registry.values()][0];
    ch.statusCb('CHANNEL_ERROR');
    expect(onChange).toHaveBeenCalledTimes(1); // immediate catch-up fetch
    jest.advanceTimersByTime(3000);
    expect(onChange).toHaveBeenCalledTimes(4);
    ch.statusCb('SUBSCRIBED'); // reconnect succeeded
    jest.advanceTimersByTime(5000);
    expect(onChange).toHaveBeenCalledTimes(4);
  });

  it('falls back to polling when channel setup throws, without throwing to the caller', () => {
    const client: any = {
      channel: () => {
        throw new Error('realtime unavailable');
      },
      removeChannel: jest.fn(),
    };
    const onChange = jest.fn();
    let stop: () => void = () => undefined;
    expect(() => {
      stop = subscribeToTable(client, { ...opts(onChange), fallbackMs: 1000 });
    }).not.toThrow();
    jest.advanceTimersByTime(2000);
    expect(onChange).toHaveBeenCalledTimes(2);
    expect(() => stop()).not.toThrow();
  });

  it('stops polling and ignores late status callbacks after cleanup', () => {
    const { client, registry } = makeClient();
    const onChange = jest.fn();
    const stop = subscribeToTable(client, { ...opts(onChange), fallbackMs: 1000 });
    const ch = [...registry.values()][0];
    ch.statusCb('TIMED_OUT');
    stop();
    onChange.mockClear();
    ch.statusCb('CLOSED');
    jest.advanceTimersByTime(5000);
    expect(onChange).not.toHaveBeenCalled();
  });

  it('swallows removeChannel rejection and onChange errors', async () => {
    const { client, registry } = makeClient();
    client.removeChannel = jest.fn(() => Promise.reject(new Error('boom')));
    const stop = subscribeToTable(
      client,
      opts(() => {
        throw new Error('refetch failed');
      }),
    );
    const ch = [...registry.values()][0];
    expect(() => ch.handlers[0]()).not.toThrow();
    expect(() => stop()).not.toThrow();
    await Promise.resolve();
  });
});
