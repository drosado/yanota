/**
 * The synced preferences file in remote storage: YAML front matter (the synced fields and when they
 * were last changed) and a short explanation for people who open it.
 */
import { parse as parseYaml, stringify as stringifyYaml } from 'yaml';
import { DEFAULT_PREFERENCES, normalizePreferences, SYNCED_KEYS, syncedPart, type SyncedPreferences } from './preferences';

export const PREFERENCES_PATH = '.yanota/preferences.md';
/** Remote files that belong to yanota itself and are never objects (lower case). */
export const CALENDAR_RULES_PATH = '.yanota/calendar.md';
export const RESERVED_PATHS: readonly string[] = [PREFERENCES_PATH, CALENDAR_RULES_PATH];

const NOTE = "yanota's appearance preferences, shared by the devices that have\n\"Sync appearance across devices\" turned on. Edit them in yanota (Settings → Appearance).\n";

export function serializePreferencesFile(prefs: SyncedPreferences, updated: string): string {
  return `---\n${stringifyYaml({ updated, ...prefs }).trimEnd()}\n---\n${NOTE}`;
}

/**
 * The preferences in a file (each invalid or missing field falls back to its default) and when they
 * were changed (null if the file does not say). Anything unreadable gives the defaults.
 */
export function parsePreferencesFile(content: string): { prefs: SyncedPreferences; updated: string | null } {
  const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(content);
  let head: Record<string, unknown> = {};
  try {
    const parsed: unknown = m ? parseYaml(m[1]) : null;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) head = parsed as Record<string, unknown>;
  } catch {
    // Unreadable YAML: defaults.
  }
  const picked = Object.fromEntries(SYNCED_KEYS.filter((k) => Object.hasOwn(head, k)).map((k) => [k, head[k]]));
  const updated = typeof head.updated === 'string' && !Number.isNaN(Date.parse(head.updated)) ? head.updated : null;
  return { prefs: syncedPart(normalizePreferences({ ...DEFAULT_PREFERENCES, ...picked })), updated };
}
