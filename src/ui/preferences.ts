/** Appearance preferences in the browser: stored per device, applied to <html>, observable. */
import { useSyncExternalStore } from 'react';
import { DEFAULT_PREFERENCES, EDITOR_WIDTH_PX, effectiveMode, FONTS, normalizePreferences, type Preferences } from '../core/preferences';

const KEY = 'yanota.preferences';

export function loadPreferences(storage: Storage = localStorage): Preferences {
  try {
    return normalizePreferences(JSON.parse(storage.getItem(KEY) ?? 'null'));
  } catch {
    return DEFAULT_PREFERENCES;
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

export const preferences = {
  get: () => current,
  /** Load from storage, apply, and follow the system's light/dark setting while the theme is "system". */
  init() {
    current = loadPreferences();
    applyPreferences(current);
    darkQuery()?.addEventListener('change', () => applyPreferences(current));
  },
  set(patch: Partial<Preferences>) {
    current = normalizePreferences({ ...current, ...patch });
    localStorage.setItem(KEY, JSON.stringify(current));
    applyPreferences(current);
    for (const l of listeners) l();
  },
  reset() {
    localStorage.removeItem(KEY);
    current = DEFAULT_PREFERENCES;
    applyPreferences(current);
    for (const l of listeners) l();
  },
  subscribe(l: () => void) {
    listeners.add(l);
    return () => void listeners.delete(l);
  },
};

export function usePreferences(): Preferences {
  return useSyncExternalStore(preferences.subscribe, preferences.get);
}
