/** App singletons: local database, repository and the sync manager (Dropbox for now). */
import { useSyncExternalStore } from 'react';
import { BUILTIN_DROPBOX_APP_KEY } from './config';
import { createDb } from './core/db';
import { Repo } from './core/repo';
import { DropboxStorage, type DropboxTokens, type TokenStore } from './core/storage/dropbox';
import { calendarRulesFormat } from './core/calendarRules';
import { SyncedFile } from './core/syncedFile';
import { SyncEngine, type SyncStatus } from './core/sync';
import { preferencesChannel, preferencesSync } from './ui/preferences';

export const db = createDb('yanota');
export const repo = new Repo(db);

/** The tag → Google calendar rules, shared by all devices through `.yanota/calendar.md`. */
export const calendarRules = new SyncedFile(calendarRulesFormat, {
  load: () => localStorage.getItem('yanota.calendar.rules'),
  save: (json) => localStorage.setItem('yanota.calendar.rules', json),
});

// ---------------------------------------------------------------- Dropbox config

const APP_KEY = 'yanota.dropbox.appKey';
const TOKENS = 'yanota.dropbox.tokens';

/**
 * The in-app route of a browser path: the path without the site's base (`/yanota/o/x` → `/o/x`
 * for base `/yanota/`). Paths outside the base are returned unchanged.
 */
export function routeOf(pathname: string, base: string = import.meta.env.BASE_URL): string {
  const prefix = base.replace(/\/+$/, '');
  return prefix && pathname.startsWith(prefix + '/') ? pathname.slice(prefix.length) : pathname;
}

/** Absolute URL of an in-app route (`/auth/dropbox`) under the site's base. */
export function appUrl(route: string, origin: string = window.location.origin, base: string = import.meta.env.BASE_URL): string {
  return origin + base.replace(/\/+$/, '') + route;
}

export const dropboxRedirectUri = () => appUrl('/auth/dropbox');

/** The app key used to connect: a per-browser override, else the build's key, else yanota's own. */
export function getDropboxAppKey(): string {
  return getDropboxAppKeyOverride() || buildDropboxAppKey();
}

/** The key this build was made with (VITE_DROPBOX_APP_KEY for self-hosted copies) or yanota's own. */
export function buildDropboxAppKey(): string {
  return (import.meta.env.VITE_DROPBOX_APP_KEY as string | undefined) || BUILTIN_DROPBOX_APP_KEY;
}

/** Per-browser override (Settings → Advanced); empty when not set. */
export function getDropboxAppKeyOverride(): string {
  return localStorage.getItem(APP_KEY) ?? '';
}

export function setDropboxAppKey(key: string) {
  if (key.trim()) localStorage.setItem(APP_KEY, key.trim());
  else localStorage.removeItem(APP_KEY);
}

export const tokenStore: TokenStore = {
  load: () => JSON.parse(localStorage.getItem(TOKENS) ?? 'null') as DropboxTokens | null,
  save: (t) => (t ? localStorage.setItem(TOKENS, JSON.stringify(t)) : localStorage.removeItem(TOKENS)),
};

// ---------------------------------------------------------------- sync manager

export interface AppSyncStatus extends SyncStatus {
  connected: boolean;
}

const LOCAL_ONLY: AppSyncStatus = { state: 'idle', lastSync: null, error: null, pending: 0, connected: false };

class SyncManager {
  private engine: SyncEngine | null = null;
  private unsub: (() => void) | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private listeners = new Set<() => void>();
  status: AppSyncStatus = LOCAL_ONLY;
  /** The app key the current tokens are used with; refreshing a token needs the key it was issued for. */
  appKey: string | null = null;

  private emit(s: AppSyncStatus) {
    this.status = s;
    for (const fn of this.listeners) fn();
  }

  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };

  /** (Re)build the engine from the current config. */
  connect() {
    this.unsub?.();
    this.engine = null;
    const key = getDropboxAppKey();
    if (!key || !tokenStore.load()) {
      this.appKey = null;
      this.emit(LOCAL_ONLY);
      return;
    }
    this.appKey = key;
    this.engine = new SyncEngine(db, new DropboxStorage(key, tokenStore), undefined, [preferencesChannel, calendarRules]);
    this.unsub = this.engine.subscribe((s) => this.emit({ ...s, connected: true }));
    this.syncNow();
  }

  /**
   * Revoke the token at Dropbox (best effort: offline or already revoked still disconnects),
   * then forget it. Local notes and the sync state stay, so reconnecting resumes.
   */
  async disconnect() {
    const key = this.appKey ?? getDropboxAppKey();
    if (key && tokenStore.load()) {
      await new DropboxStorage(key, tokenStore).revoke().catch((e) => console.warn('[yanota] token revocation failed', e));
    }
    tokenStore.save(null);
    this.connect();
  }

  syncNow() {
    if (!this.engine || !navigator.onLine) return;
    this.engine.sync().catch((e) => console.warn('[yanota] sync failed', e));
  }

  /** Debounced sync after local edits. */
  schedule(delay = 2000) {
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => this.syncNow(), delay);
  }

  init() {
    preferencesSync.onChange(() => this.schedule());
    calendarRules.subscribe(() => calendarRules.unsent && this.schedule());
    window.addEventListener('storage', (e) => e.key === 'yanota.calendar.rules' && calendarRules.reload());
    this.connect();
    repo.onChange(() => this.schedule());
    setInterval(() => this.syncNow(), 30_000);
    window.addEventListener('focus', () => this.syncNow());
    window.addEventListener('online', () => this.syncNow());
  }
}

export const syncManager = new SyncManager();

export function useSyncStatus(): AppSyncStatus {
  return useSyncExternalStore(syncManager.subscribe, () => syncManager.status);
}
