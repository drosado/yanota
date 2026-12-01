/** Appearance preferences in the browser: stored per device, applied to <html>, observable. */
import { useSyncExternalStore } from 'react';
import { DEFAULT_PREFERENCES, EDITOR_WIDTH_PX, effectiveMode, FONTS, normalizePreferences, type Preferences } from '../core/preferences';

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

export const preferences = {
  get: () => current,
  /** Load from storage, apply, and follow the system's light/dark setting and changes made in other tabs. */
  init() {
    current = loadPreferences();
    applyPreferences(current);
    stopFollowing();
    // Subscribers re-read computed colours (the graph canvas), so they are notified on a system switch too.
    const onSystem = () => show(current);
    const onStorage = (e: StorageEvent) => e.key === KEY && show(loadPreferences());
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
    show(next);
    store((s) => s.setItem(KEY, JSON.stringify(next)));
  },
  reset() {
    show(DEFAULT_PREFERENCES);
    store((s) => s.removeItem(KEY));
  },
  subscribe(l: () => void) {
    listeners.add(l);
    return () => void listeners.delete(l);
  },
};

export function usePreferences(): Preferences {
  return useSyncExternalStore(preferences.subscribe, preferences.get);
}
