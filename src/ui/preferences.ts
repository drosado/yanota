/** Appearance preferences in the browser: stored per device, applied to <html>, observable. */
import { useSyncExternalStore } from 'react';
import { DEFAULT_PREFERENCES, EDITOR_WIDTH_PX, effectiveMode, FONTS, normalizePreferences, SYNCED_KEYS, syncedPart, type Preferences, type SyncedPreferences } from '../core/preferences';
import { parsePreferencesFile, PREFERENCES_PATH, serializePreferencesFile } from '../core/preferencesFile';
import type { SettingsChannel } from '../core/sync';

const KEY = 'yanota.preferences';

/** The stored preferences, or the defaults when storage is empty, corrupt or unavailable. */
export function loadPreferences(storage?: Storage): Preferences {
  try {
    return normalizePreferences(JSON.parse((storage ?? localStorage).getItem(KEY) ?? 'null'));
  } catch {
    return DEFAULT_PREFERENCES;
  }
}

/** Writes to localStorage, ignoring failures (storage blocked or full). */
function store(write: (s: Storage) => void) {
  try {
    write(localStorage);
  } catch {
    // The preferences then last for this page load only.
  }
}

/** Sets the attributes and CSS variables that styles.css reads. */
export function applyPreferences(p: Preferences, root: HTMLElement = document.documentElement, systemPrefersDark = prefersDark()) {
  root.dataset.mode = effectiveMode(p.theme, systemPrefersDark);
  root.dataset.palette = p.palette;
  root.style.setProperty('--font-ui', FONTS[p.uiFont].stack);
  root.style.setProperty('--font-editor', FONTS[p.editorFont].stack);
  root.style.setProperty('--font-size', `${p.fontSize}px`);
  root.style.setProperty('--editor-width', `${EDITOR_WIDTH_PX[p.editorWidth]}px`);
}

const darkQuery = () => (typeof matchMedia === 'function' ? matchMedia('(prefers-color-scheme: dark)') : null);
const prefersDark = () => darkQuery()?.matches ?? false;

let current: Preferences = DEFAULT_PREFERENCES;
const listeners = new Set<() => void>();
let stopFollowing = () => {};

/** Applies `p` and notifies subscribers with a new snapshot object, so they re-render even when the values are equal. */
function show(p: Preferences) {
  current = { ...p };
  applyPreferences(current);
  for (const l of listeners) l();
}

// ---------------------------------------------------------------- sync across devices

interface SyncState {
  enabled: boolean;
  /** Revision of the remote preferences file last received or uploaded. */
  rev: string | null;
  /** Its content, kept even while sync is off, so turning sync on can adopt it. */
  remote: { prefs: SyncedPreferences; updated: string | null } | null;
  /** A local change to the synced preferences is waiting to be uploaded. */
  dirty: boolean;
  /** When the synced preferences were last changed on this device. */
  localUpdated: string | null;
}

const SYNC_KEY = 'yanota.preferences.sync';
const NO_SYNC: SyncState = { enabled: false, rev: null, remote: null, dirty: false, localUpdated: null };

function loadSyncState(): SyncState {
  try {
    const o = JSON.parse(localStorage.getItem(SYNC_KEY) ?? 'null') as Partial<SyncState> | null;
    if (!o || typeof o !== 'object') return NO_SYNC;
    const remote = o.remote && typeof o.remote === 'object' ? { prefs: syncedPart(normalizePreferences(o.remote.prefs)), updated: typeof o.remote.updated === 'string' ? o.remote.updated : null } : null;
    return {
      enabled: o.enabled === true,
      rev: typeof o.rev === 'string' ? o.rev : null,
      remote,
      dirty: o.dirty === true,
      localUpdated: typeof o.localUpdated === 'string' ? o.localUpdated : null,
    };
  } catch {
    return NO_SYNC;
  }
}

let sync: SyncState = NO_SYNC;
const syncListeners = new Set<() => void>();
let requestSync = () => {};

function setSync(next: SyncState) {
  sync = next;
  store((s) => s.setItem(SYNC_KEY, JSON.stringify(sync)));
  for (const l of syncListeners) l();
}

/** Shows `remote` (the synced part) while keeping this device's text size and page width. */
function adopt(remote: SyncedPreferences) {
  const next = normalizePreferences({ ...current, ...remote });
  show(next);
  store((s) => s.setItem(KEY, JSON.stringify(next)));
}

function changedLocally() {
  if (!sync.enabled) return;
  setSync({ ...sync, dirty: true, localUpdated: new Date().toISOString() });
  requestSync();
}

/** Upload in flight: what it carries and which local change, so a newer change made meanwhile stays pending. */
let uploading: { prefs: SyncedPreferences; updated: string } | null = null;

/** The SyncEngine's view of the synced preferences file. */
export const preferencesChannel: SettingsChannel = {
  path: PREFERENCES_PATH,
  get rev() {
    return sync.rev;
  },
  get unsent() {
    return sync.enabled && sync.dirty;
  },
  received(content, rev) {
    const remote = parsePreferencesFile(content);
    // An unsent local change wins only if it is newer than the remote one.
    const keepLocal = sync.enabled && sync.dirty && !!sync.localUpdated && (!remote.updated || Date.parse(sync.localUpdated) > Date.parse(remote.updated));
    if (sync.enabled && !keepLocal) adopt(remote.prefs);
    setSync({ ...sync, rev, remote, dirty: keepLocal });
  },
  removed() {
    setSync({ ...sync, rev: null, remote: null, dirty: sync.enabled, localUpdated: sync.localUpdated ?? new Date().toISOString() });
  },
  outgoing() {
    if (!sync.enabled || !sync.dirty) return null;
    uploading = { prefs: syncedPart(current), updated: sync.localUpdated ?? new Date().toISOString() };
    return { content: serializePreferencesFile(uploading.prefs, uploading.updated), baseRev: sync.rev };
  },
  uploaded(rev) {
    const sent = uploading;
    uploading = null;
    setSync({ ...sync, rev, remote: sent, dirty: sync.localUpdated !== sent?.updated });
  },
  reset() {
    setSync({ ...sync, rev: null, remote: null, dirty: sync.enabled, localUpdated: sync.localUpdated ?? new Date().toISOString() });
  },
};

export const preferencesSync = {
  get: () => sync,
  /** Turn sync on: adopt the synced preferences if there are any, else upload this device's. */
  enable() {
    if (sync.remote) {
      adopt(sync.remote.prefs);
      setSync({ ...sync, enabled: true, dirty: false });
    } else {
      setSync({ ...sync, enabled: true, dirty: true, localUpdated: new Date().toISOString() });
    }
    requestSync();
  },
  disable() {
    setSync({ ...sync, enabled: false, dirty: false });
  },
  /** Sets the function to call when there is something to upload. */
  onChange(fn: () => void) {
    requestSync = fn;
  },
  subscribe(l: () => void) {
    syncListeners.add(l);
    return () => void syncListeners.delete(l);
  },
};

export function usePreferencesSync(): SyncState {
  return useSyncExternalStore(preferencesSync.subscribe, preferencesSync.get);
}

export const preferences = {
  get: () => current,
  /** Load from storage, apply, and follow the system's light/dark setting and changes made in other tabs. */
  init() {
    current = loadPreferences();
    sync = loadSyncState();
    applyPreferences(current);
    stopFollowing();
    // Subscribers re-read computed colours (the graph canvas), so they are notified on a system switch too.
    const onSystem = () => show(current);
    const onStorage = (e: StorageEvent) => {
      if (e.key === KEY) show(loadPreferences());
      if (e.key === SYNC_KEY) {
        sync = loadSyncState();
        for (const l of syncListeners) l();
      }
    };
    const query = darkQuery();
    query?.addEventListener('change', onSystem);
    window.addEventListener('storage', onStorage);
    stopFollowing = () => {
      query?.removeEventListener('change', onSystem);
      window.removeEventListener('storage', onStorage);
    };
  },
  set(patch: Partial<Preferences>) {
    const next = normalizePreferences({ ...current, ...patch });
    const syncedChange = SYNCED_KEYS.some((k) => next[k] !== current[k]);
    show(next);
    store((s) => s.setItem(KEY, JSON.stringify(next)));
    if (syncedChange) changedLocally();
  },
  reset() {
    const syncedChange = SYNCED_KEYS.some((k) => DEFAULT_PREFERENCES[k] !== current[k]);
    show(DEFAULT_PREFERENCES);
    store((s) => s.removeItem(KEY));
    if (syncedChange) changedLocally();
  },
  subscribe(l: () => void) {
    listeners.add(l);
    return () => void listeners.delete(l);
  },
};

export function usePreferences(): Preferences {
  return useSyncExternalStore(preferences.subscribe, preferences.get);
}
