/**
 * P0 regression: iOS crash "cannot add `postgres_changes` callbacks for realtime:hazard:… after
 * `subscribe()`". The mockFake client reproduces @supabase/realtime-js 2.118 semantics exactly:
 * channel(topic) returns the EXISTING channel for a registered topic, on() throws once the channel
 * is joining/joined, and removeChannel() completes asynchronously.
 */
import { AppState } from 'react-native';
import { act, renderHook } from '@testing-library/react-native';

type Status = 'SUBSCRIBED' | 'CHANNEL_ERROR' | 'TIMED_OUT' | 'CLOSED';
class MockFakeChannel {
  state: 'closed' | 'joining' | 'joined' = 'closed';
  bindings: { filter: Record<string, unknown>; cb: () => void }[] = [];
  statusCb: ((s: Status) => void) | null = null;
  constructor(public topic: string) {}
  on(type: string, filter: Record<string, unknown>, cb: () => void) {
    if (this.state !== 'closed' && type === 'postgres_changes') {
      throw new Error(`cannot add \`${type}\` callbacks for ${this.topic} after \`subscribe()\`.`);
    }
    this.bindings.push({ filter, cb });
    return this;
  }
  subscribe(cb?: (s: Status) => void) {
    this.state = 'joining';
    this.statusCb = cb ?? null;
    return this;
  }
  emitStatus(s: Status) {
    if (s === 'SUBSCRIBED') this.state = 'joined';
    this.statusCb?.(s);
  }
  emitChange() {
    for (const b of this.bindings) b.cb();
  }
}
const mockFake = {
  channels: [] as MockFakeChannel[],
  throwOnChannel: false,
  channel(name: string) {
    if (mockFake.throwOnChannel) throw new Error('socket unavailable');
    const topic = `realtime:${name}`;
    const exists = mockFake.channels.find((c) => c.topic === topic);
    if (exists) return exists; // realtime-js: same topic -> same (possibly joined) channel
    const c = new MockFakeChannel(topic);
    mockFake.channels.push(c);
    return c;
  },
  removeChannel(c: MockFakeChannel) {
    // asynchronous, like the real client
    return new Promise<'ok'>((resolve) => setTimeout(() => {
      mockFake.channels = mockFake.channels.filter((x) => x !== c);
      resolve('ok');
    }, 0));
  },
  removeAllChannels: jest.fn(async () => { mockFake.channels = []; return []; }),
};
jest.mock('@/lib/supabase', () => ({
  get supabase() {
    return mockFake; // lazy: imports are hoisted above this file's declarations
  },
}));

import { subscribeRealtime, useRealtime } from '@/lib/realtime';

const CH = [{ event: 'INSERT' as const, table: 'status_history', filter: 'hazard_id=eq.h1' }];
let appStateHandlers: ((s: string) => void)[] = [];

beforeEach(() => {
  jest.useFakeTimers();
  mockFake.channels = [];
  mockFake.throwOnChannel = false;
  appStateHandlers = [];
  jest.spyOn(AppState, 'addEventListener').mockImplementation(((_t: string, h: (s: string) => void) => {
    appStateHandlers.push(h);
    return { remove: () => { appStateHandlers = appStateHandlers.filter((x) => x !== h); } };
  }) as never);
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

describe('root cause reproduction (old pattern)', () => {
  it('the previous code crashes when the same hazard screen is reopened before removal finishes', () => {
    const open = () => mockFake.channel('hazard:h1').on('postgres_changes', {}, () => undefined).subscribe();
    const first = open();
    void mockFake.removeChannel(first as unknown as MockFakeChannel); // unmount: async removal still pending
    expect(open).toThrow(/cannot add `postgres_changes` callbacks for realtime:hazard:h1 after `subscribe\(\)`/);
  });
});

describe('subscribeRealtime', () => {
  it('registers callbacks before subscribe and uses a unique topic per subscription', () => {
    const a = subscribeRealtime({ name: 'hazard:h1', changes: CH, refetch: jest.fn() }, mockFake as never);
    const b = subscribeRealtime({ name: 'hazard:h1', changes: CH, refetch: jest.fn() }, mockFake as never);
    expect(mockFake.channels).toHaveLength(2);
    expect(mockFake.channels[0]!.topic).not.toBe(mockFake.channels[1]!.topic);
    for (const c of mockFake.channels) expect(c.bindings).toHaveLength(1);
    a(); b();
  });

  it('repeated open/close of the same screen never throws (removal still pending)', () => {
    expect(() => {
      for (let i = 0; i < 50; i++) {
        const stop = subscribeRealtime({ name: 'hazard:h1', changes: CH, refetch: jest.fn() }, mockFake as never);
        stop();
      }
    }).not.toThrow();
    jest.runOnlyPendingTimers();
    expect(mockFake.channels).toHaveLength(0); // every channel cleaned up
  });

  it('a change triggers refetch; joining (and re-joining) catches up once', () => {
    const refetch = jest.fn();
    const stop = subscribeRealtime({ name: 'hazard:h1', changes: CH, refetch }, mockFake as never);
    const ch = mockFake.channels[0]!;
    ch.emitStatus('SUBSCRIBED');
    expect(refetch).toHaveBeenCalledTimes(1);
    ch.emitChange();
    expect(refetch).toHaveBeenCalledTimes(2);
    stop();
  });

  it('reconnect: error starts polling, re-SUBSCRIBED stops it and refetches', () => {
    const refetch = jest.fn();
    const stop = subscribeRealtime({ name: 'hazard:h1', changes: CH, refetch, fallbackMs: 1000 }, mockFake as never);
    const ch = mockFake.channels[0]!;
    ch.emitStatus('CHANNEL_ERROR');
    jest.advanceTimersByTime(3000);
    expect(refetch).toHaveBeenCalledTimes(3); // polling fallback while disconnected
    ch.emitStatus('SUBSCRIBED');
    expect(refetch).toHaveBeenCalledTimes(4);
    jest.advanceTimersByTime(5000);
    expect(refetch).toHaveBeenCalledTimes(4); // polling stopped after reconnect
    ch.emitStatus('TIMED_OUT');
    jest.advanceTimersByTime(1000);
    expect(refetch).toHaveBeenCalledTimes(5);
    stop();
    jest.advanceTimersByTime(5000);
    expect(refetch).toHaveBeenCalledTimes(5); // nothing after cleanup
  });

  it('a Realtime failure never throws; it falls back to polling', () => {
    mockFake.throwOnChannel = true;
    const refetch = jest.fn();
    let stop: () => void = () => undefined;
    expect(() => { stop = subscribeRealtime({ name: 'hazard:h1', changes: CH, refetch, fallbackMs: 1000 }, mockFake as never); }).not.toThrow();
    jest.advanceTimersByTime(2000);
    expect(refetch).toHaveBeenCalledTimes(2);
    stop();
  });

  it('a throwing refetch cannot crash the status or change handlers', () => {
    const stop = subscribeRealtime({ name: 'hazard:h1', changes: CH, refetch: () => { throw new Error('boom'); } }, mockFake as never);
    const ch = mockFake.channels[0]!;
    expect(() => { ch.emitStatus('SUBSCRIBED'); ch.emitChange(); }).not.toThrow();
    stop();
    expect(() => stop()).not.toThrow(); // idempotent cleanup
  });
});

describe('useRealtime hook', () => {
  it('repeated navigation (mount/unmount/remount) and Retry re-renders do not crash or duplicate', async () => {
    const refetch = jest.fn();
    for (let i = 0; i < 10; i++) {
      const h = await renderHook((_p: { n: number }) => useRealtime('hazard:h1', CH, refetch), { initialProps: { n: 0 } });
      await h.rerender({ n: 1 }); // e.g. Retry button / query state change
      await h.rerender({ n: 2 });
      expect(mockFake.channels.filter((c) => c.topic.startsWith('realtime:hazard:h1')).length).toBeLessThanOrEqual(i + 1);
      await h.unmount();
    }
    await act(async () => { jest.runOnlyPendingTimers(); });
    expect(mockFake.channels).toHaveLength(0);
  });

  it('re-subscribes once when the user (key) changes and stops when signed out', async () => {
    const refetch = jest.fn();
    const h = await renderHook(({ uid }: { uid: string | null }) => useRealtime(uid ? `notifications:${uid}` : null, [{ event: '*', table: 'notifications', filter: `user_id=eq.${uid}` }], refetch), { initialProps: { uid: 'u1' as string | null } });
    expect(mockFake.channels).toHaveLength(1);
    await h.rerender({ uid: 'u2' });
    await act(async () => { jest.runOnlyPendingTimers(); });
    expect(mockFake.channels.map((c) => c.topic.split(':')[2])).toEqual(['u2']);
    await h.rerender({ uid: null });
    await act(async () => { jest.runOnlyPendingTimers(); });
    expect(mockFake.channels).toHaveLength(0);
    await h.unmount();
  });

  it('background -> foreground refreshes data and keeps a single listener', async () => {
    const refetch = jest.fn();
    const h = await renderHook(() => useRealtime('hazard:h1', CH, refetch));
    expect(appStateHandlers).toHaveLength(1);
    await act(async () => { appStateHandlers[0]!('background'); });
    expect(refetch).not.toHaveBeenCalled();
    await act(async () => { appStateHandlers[0]!('active'); });
    expect(refetch).toHaveBeenCalledTimes(1);
    await h.unmount();
    expect(appStateHandlers).toHaveLength(0);
  });

  it('uses the latest refetch without re-subscribing', async () => {
    const first = jest.fn();
    const second = jest.fn();
    const h = await renderHook(({ f }: { f: () => void }) => useRealtime('hazard:h1', CH, f), { initialProps: { f: first } });
    const topic = mockFake.channels[0]!.topic;
    await h.rerender({ f: second });
    expect(mockFake.channels[0]!.topic).toBe(topic);
    mockFake.channels[0]!.emitChange();
    expect(second).toHaveBeenCalledTimes(1);
    expect(first).not.toHaveBeenCalled();
    await h.unmount();
  });
});

describe('codebase guard', () => {
  it('no screen calls supabase.channel() directly (all Realtime goes through src/lib/realtime.ts)', () => {
    const fs = jest.requireActual<typeof import('fs')>('fs');
    const path = jest.requireActual<typeof import('path')>('path');
    const root = path.join(__dirname, '../../src');
    const offenders: string[] = [];
    const walk = (dir: string) => {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const f = path.join(dir, e.name);
        if (e.isDirectory()) walk(f);
        else if (/\.(ts|tsx)$/.test(e.name) && !f.endsWith(path.join('lib', 'realtime.ts')) && /\.channel\(/.test(fs.readFileSync(f, 'utf8'))) offenders.push(path.relative(root, f));
      }
    };
    walk(root);
    expect(offenders).toEqual([]);
  });
});
