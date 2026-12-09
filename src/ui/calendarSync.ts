/** Runs the meeting → Google Calendar push after changes, and reports its state for Settings. */
import { useSyncExternalStore } from 'react';
import { appUrl, calendarRules, db, repo } from '../app';
import { CalendarPusher } from '../core/calendarPush';
import { googleAccounts, isExpired } from './googleAccounts';

export interface CalendarSyncStatus {
  running: boolean;
  lastRun: string | null;
  /** Accounts that need Reconnect before some meetings can be pushed. */
  waiting: string[];
  error: string | null;
}

let status: CalendarSyncStatus = { running: false, lastRun: null, waiting: [], error: null };
const listeners = new Set<() => void>();
const setStatus = (patch: Partial<CalendarSyncStatus>) => {
  status = { ...status, ...patch };
  for (const l of listeners) l();
};

const pusher = new CalendarPusher({
  db,
  repo,
  rules: () => calendarRules.value,
  token: (account) => {
    const a = googleAccounts.get(account);
    return a && !isExpired(a) ? a.accessToken : null;
  },
  connected: (account) => !!googleAccounts.get(account),
  expired: (account, token) => {
    const a = googleAccounts.get(account);
    if (a?.accessToken === token) googleAccounts.put({ ...a, expiresAt: 0 });
  },
  link: (id) => appUrl(`/o/${id}`),
  timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
});

let timer: ReturnType<typeof setTimeout> | null = null;

export const calendarSync = {
  get: () => status,
  subscribe(l: () => void) {
    listeners.add(l);
    return () => void listeners.delete(l);
  },
  /** Pushes now; resolves when the pass ends. Nothing runs while no Google account is connected. */
  async runNow() {
    if (!googleAccounts.list().length || !navigator.onLine) return;
    setStatus({ running: true });
    try {
      // One pass at a time across tabs: a tab that has not seen another's insert would create the event again.
      const r = navigator.locks ? await navigator.locks.request('yanota.calendar.push', () => pusher.run()) : await pusher.run();
      setStatus({ running: false, lastRun: new Date().toISOString(), waiting: r.waiting, error: null });
    } catch (e) {
      setStatus({ running: false, error: e instanceof Error ? e.message : String(e) });
    }
  },
  /** Debounced push after edits. */
  schedule(delay = 3000) {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => void calendarSync.runNow(), delay);
  },
  init() {
    repo.onChange(() => calendarSync.schedule());
    calendarRules.subscribe(() => calendarSync.schedule(500));
    googleAccounts.subscribe(() => calendarSync.schedule(500));
    setInterval(() => void calendarSync.runNow(), 60_000);
    calendarSync.schedule(1000);
  },
};

export function useCalendarSync(): CalendarSyncStatus {
  return useSyncExternalStore(calendarSync.subscribe, calendarSync.get);
}
