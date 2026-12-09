// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { calendarRules, repo } from '../../app';
import { calendarSync } from '../calendarSync';
import { googleAccounts } from '../googleAccounts';
import { resetDb } from './helpers';

const HOUR = 3600_000;

function fakeEvents(status = 200) {
  const fetch = vi.fn(async () => new Response(JSON.stringify({ id: 'ev1' }), { status, headers: { 'Content-Type': 'application/json' } }));
  vi.stubGlobal('fetch', fetch);
  return fetch;
}

beforeEach(async () => {
  await resetDb();
  localStorage.clear();
  googleAccounts.reload();
  calendarRules.reload();
});
afterEach(() => {
  Reflect.deleteProperty(navigator, 'locks');
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function meetingForGoogle() {
  googleAccounts.put({ email: 'me@gmail.com', accessToken: 'tok', expiresAt: Date.now() + HOUR });
  calendarRules.update({ rules: [], fallback: { account: 'me@gmail.com', calendar: 'fam', calendarName: 'Family' } });
  await repo.create('meeting', 'Dinner', { props: { start: '2026-12-10T20:00' } });
}

describe('calendarSync', () => {
  it('does not run, or change its status, while no Google account is connected or offline', async () => {
    const fetch = fakeEvents();
    await repo.create('meeting', 'Dinner', { props: { start: '2026-12-10T20:00' } });
    const before = calendarSync.get();
    await calendarSync.runNow();
    expect(fetch).not.toHaveBeenCalled();
    expect(calendarSync.get()).toBe(before);

    await meetingForGoogle();
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    await calendarSync.runNow();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('reports a failed pass, and clears the error after a good one', async () => {
    await meetingForGoogle();
    fakeEvents(500);
    await calendarSync.runNow();
    expect(calendarSync.get()).toMatchObject({ running: false, error: expect.stringContaining('Google API 500') });
    fakeEvents();
    await calendarSync.runNow();
    expect(calendarSync.get()).toMatchObject({ running: false, error: null, lastRun: expect.any(String) });
  });

  it('runs the pass under a lock shared by the tabs of this browser', async () => {
    await meetingForGoogle();
    const fetch = fakeEvents();
    const request = vi.fn((_name: string, fn: () => Promise<unknown>) => fn());
    Object.defineProperty(navigator, 'locks', { value: { request }, configurable: true });
    await calendarSync.runNow();
    expect(request).toHaveBeenCalledWith('yanota.calendar.push', expect.any(Function));
    expect(fetch).toHaveBeenCalled();
  });

  it('schedule runs once after the last of several calls', () => {
    vi.useFakeTimers();
    const run = vi.spyOn(calendarSync, 'runNow').mockResolvedValue();
    calendarSync.schedule(1000);
    vi.advanceTimersByTime(900);
    calendarSync.schedule(1000);
    vi.advanceTimersByTime(900);
    expect(run).not.toHaveBeenCalled();
    vi.advanceTimersByTime(100);
    expect(run).toHaveBeenCalledTimes(1);
  });
});
