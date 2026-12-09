/**
 * Which Google calendar a meeting goes to, chosen by its tags: shared by every device through
 * `.yanota/calendar.md` (YAML front matter).
 */
import { parse as parseYaml, stringify as stringifyYaml } from 'yaml';
import { CALENDAR_RULES_PATH } from './preferencesFile';
import type { SyncedFileFormat } from './syncedFile';

export interface CalendarTarget {
  /** Google account email. */
  account: string;
  /** Google calendar id. */
  calendar: string;
  /** Shown while the account is not connected on this device. */
  calendarName: string;
}

export interface CalendarRule extends CalendarTarget {
  /** Tag object id. */
  tag: string;
}

export interface CalendarRules {
  /** Checked in order; the first rule whose tag the meeting has wins. */
  rules: CalendarRule[];
  /** For meetings that match no rule; null: they are not pushed. */
  fallback: CalendarTarget | null;
}

export const NO_CALENDAR_RULES: CalendarRules = { rules: [], fallback: null };

/** The calendar for a meeting with these tags, or null. */
export function calendarFor(rules: CalendarRules, tags: readonly string[]): CalendarTarget | null {
  return rules.rules.find((r) => tags.includes(r.tag)) ?? rules.fallback;
}

const str = (v: unknown) => (typeof v === 'string' ? v : '');

function target(v: unknown): CalendarTarget | null {
  if (!v || typeof v !== 'object') return null;
  const o = v as Record<string, unknown>;
  const t = { account: str(o.account), calendar: str(o.calendar), calendarName: str(o.calendarName) || str(o.calendar) };
  return t.account && t.calendar ? t : null;
}

const NOTE =
  "Which Google calendar yanota puts each meeting in, by tag (tag ids), shared by all devices.\nEdit it in yanota (Settings → Meetings in Google Calendar).\n";

export const calendarRulesFormat: SyncedFileFormat<CalendarRules> = {
  path: CALENDAR_RULES_PATH,
  empty: NO_CALENDAR_RULES,
  serialize(value, updated) {
    const head = { updated, default: value.fallback, rules: value.rules };
    return `---\n${stringifyYaml(head).trimEnd()}\n---\n${NOTE}`;
  },
  parse(content) {
    let head: Record<string, unknown> = {};
    try {
      const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(content);
      const parsed: unknown = m ? parseYaml(m[1]) : null;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) head = parsed as Record<string, unknown>;
    } catch {
      // Unreadable YAML: no rules.
    }
    const rules = (Array.isArray(head.rules) ? head.rules : []).flatMap((r: unknown) => {
      const t = target(r);
      const tag = str((r as Record<string, unknown> | null)?.tag);
      return t && tag ? [{ tag, ...t }] : [];
    });
    const updated = typeof head.updated === 'string' && !Number.isNaN(Date.parse(head.updated)) ? head.updated : null;
    return { value: { rules, fallback: target(head.default) }, updated };
  },
};
