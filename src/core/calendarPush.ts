/**
 * Pushes meetings to Google Calendar (yanota → Google only): each meeting with a start goes to the
 * calendar its tags select (`calendarFor`). Where a meeting was pushed is kept in its own hidden
 * fields (`gcalAccount`, `gcalCalendar`, `gcalEventId`, `gcalHash`), so every device knows about
 * the event; a per-device list of pushed events lets a deleted meeting's event be removed.
 */
import { calendarFor, type CalendarRules, type CalendarTarget } from './calendarRules';
import type { StoredObject, YanotaDB } from './db';
import { GoogleCalendarApi, GoogleHttpError, GoogleNotFoundError, type GoogleEvent } from './google';
import type { Repo } from './repo';
import { AuthError } from './storage/types';

const PUSHED_KEY = 'gcal.pushed';
const str = (v: unknown) => (typeof v === 'string' ? v : '');

interface Pushed {
  account: string;
  calendar: string;
  eventId: string;
}

export interface CalendarPushResult {
  /** Accounts that need a new sign-in before some meetings can be pushed. */
  waiting: string[];
  /** Meetings created, updated, moved or removed in Google. */
  changed: number;
}

/** The meeting as a Google event, or null when it has no valid start. `timeZone` is the user's (IANA). */
export function toGoogleEvent(m: Pick<StoredObject, 'id' | 'title' | 'body' | 'props'>, opts: { timeZone: string; link: string; attendees: string[] }): GoogleEvent | null {
  const start = typeof m.props.start === 'string' ? m.props.start : '';
  const end = typeof m.props.end === 'string' ? m.props.end : '';
  const description = [opts.attendees.length ? `Attendees: ${opts.attendees.join(', ')}` : '', m.body.trim(), `Open in yanota: ${opts.link}`]
    .filter(Boolean)
    .join('\n\n');
  const base = {
    status: 'confirmed' as const,
    summary: m.title || 'Untitled',
    description,
    ...(typeof m.props.location === 'string' && m.props.location ? { location: m.props.location } : {}),
    extendedProperties: { private: { yanotaId: m.id } },
  };
  if (/^\d{4}-\d{2}-\d{2}$/.test(start)) {
    const last = /^\d{4}-\d{2}-\d{2}/.test(end) && end.slice(0, 10) >= start ? end.slice(0, 10) : start;
    return { ...base, start: { date: start }, end: { date: nextDay(last) } };
  }
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(start)) return null;
  const stop = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(end) && end > start ? end : plusHour(start);
  return { ...base, start: { dateTime: `${start}:00`, timeZone: opts.timeZone }, end: { dateTime: `${stop}:00`, timeZone: opts.timeZone } };
}

const pad = (n: number) => String(n).padStart(2, '0');
const localIso = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

function nextDay(date: string): string {
  const d = new Date(`${date}T12:00:00`);
  d.setDate(d.getDate() + 1);
  return localIso(d);
}

/** Wall-clock arithmetic: `YYYY-MM-DDTHH:mm` one hour later. */
function plusHour(dt: string): string {
  const d = new Date(Date.UTC(+dt.slice(0, 4), +dt.slice(5, 7) - 1, +dt.slice(8, 10), +dt.slice(11, 13) + 1, +dt.slice(14, 16)));
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}T${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
}

/**
 * The Google event id for a meeting: the same on every device (hex of the meeting id), so a second
 * device's insert of the same meeting fails with 409 instead of creating a duplicate.
 */
export function googleEventId(meetingId: string): string {
  return Array.from(new TextEncoder().encode(meetingId), (b) => b.toString(16).padStart(2, '0')).join('');
}

/** A short, stable hash of the event yanota would write (FNV-1a over its JSON). */
export function eventHash(e: GoogleEvent): string {
  let h = 0x811c9dc5;
  for (const c of JSON.stringify(e)) h = Math.imul(h ^ c.charCodeAt(0), 0x01000193) >>> 0;
  return h.toString(36);
}

export type MeetingCalendarState =
  | { kind: 'no-start' | 'no-calendar' }
  | { kind: 'synced' | 'pending' | 'waiting' | 'not-connected'; target: CalendarTarget };

/**
 * What the push does with a meeting: copied and up to date, about to be copied, waiting for its
 * account to be reconnected (`expired`) or connected on this device (`absent`), or not copied.
 */
export function meetingCalendarState(
  m: Pick<StoredObject, 'id' | 'title' | 'body' | 'props'>,
  rules: CalendarRules,
  attendees: string[],
  account: (email: string) => 'valid' | 'expired' | 'absent',
): MeetingCalendarState {
  const event = toGoogleEvent(m, { timeZone: '', link: '', attendees });
  if (!event) return { kind: 'no-start' };
  const target = calendarFor(rules, Array.isArray(m.props.tags) ? m.props.tags : []);
  if (!target) return { kind: 'no-calendar' };
  const pushedThere =
    !!m.props.gcalEventId && str(m.props.gcalAccount).toLowerCase() === target.account.toLowerCase() && m.props.gcalCalendar === target.calendar;
  if (pushedThere && m.props.gcalHash === eventHash(event)) return { kind: 'synced', target };
  const a = account(target.account);
  return { kind: a === 'valid' ? 'pending' : a === 'expired' ? 'waiting' : 'not-connected', target };
}

export interface CalendarPushDeps {
  db: YanotaDB;
  repo: Repo;
  rules: () => CalendarRules;
  /** A valid access token for the account, or null when it is not connected or has expired. */
  token: (account: string) => string | null;
  /** Whether the account is connected on this device, valid or expired; others are not reported as waiting. Default: all. */
  connected?: (account: string) => boolean;
  /** Called with the token Google rejected. */
  expired: (account: string, token: string) => void;
  link: (id: string) => string;
  timeZone: string;
}

const PUSH_STATE_KEYS = ['gcalEventId', 'gcalAccount', 'gcalCalendar', 'gcalHash'];

/** The props without the Google Calendar push state. */
export function withoutPushState<T>(props: Record<string, T>): Record<string, T> {
  return Object.fromEntries(Object.entries(props).filter(([k]) => !PUSH_STATE_KEYS.includes(k)));
}


export class CalendarPusher {
  private running: Promise<CalendarPushResult> | null = null;

  constructor(private deps: CalendarPushDeps) {}

  /** One pass over all meetings; concurrent calls share the pass in progress. */
  run(): Promise<CalendarPushResult> {
    return (this.running ??= this.pass().finally(() => (this.running = null)));
  }

  private async pass(): Promise<CalendarPushResult> {
    const { db, repo } = this.deps;
    const waiting = new Set<string>();
    let changed = 0;
    let failure: unknown = null;
    const pushed = ((await db.meta.get(PUSHED_KEY))?.value ?? {}) as Record<string, Pushed>;
    const savePushed = () => db.meta.put({ key: PUSHED_KEY, value: pushed });

    /** The API for an account, or null (the account is then reported as waiting). */
    const api = (account: string) => {
      const t = this.deps.token(account);
      if (!t && (this.deps.connected?.(account) ?? true)) waiting.add(account);
      return t ? { g: new GoogleCalendarApi(t), t } : null;
    };
    /** Runs a Google call; a rejected token marks the account expired and waiting, another error is kept for the end of the pass. */
    const google = async <T>(account: string, call: (g: GoogleCalendarApi) => Promise<T>): Promise<{ ok: true; value: T } | { ok: false }> => {
      const a = api(account);
      if (!a) return { ok: false };
      try {
        return { ok: true, value: await call(a.g) };
      } catch (e) {
        if (e instanceof AuthError) {
          this.deps.expired(account, a.t);
          waiting.add(account);
        } else failure ??= e;
        return { ok: false };
      }
    };

    const meetings = (await db.objects.where('type').equals('meeting').toArray()).filter((m) => !m.deleted);
    const live = new Set(meetings.map((m) => m.id));

    // Events of meetings deleted since they were pushed (on this device or another).
    for (const [id, p] of Object.entries(pushed)) {
      if (live.has(id)) continue;
      const r = await google(p.account, (g) => g.deleteEvent(p.calendar, p.eventId));
      if (!r.ok) continue;
      delete pushed[id];
      changed++;
      await savePushed();
    }

    const people = new Map((await db.objects.where('type').equals('person').toArray()).map((p) => [p.id, p.title]));
    for (const m of meetings) {
      const tags = Array.isArray(m.props.tags) ? m.props.tags : [];
      const attendees = (Array.isArray(m.props.attendees) ? m.props.attendees : []).map((id) => people.get(id)).filter((n): n is string => !!n);
      const event = toGoogleEvent(m, { timeZone: this.deps.timeZone, link: this.deps.link(m.id), attendees });
      const target = event ? calendarFor(this.deps.rules(), tags) : null;
      const current: Pushed | null = m.props.gcalEventId
        ? { account: str(m.props.gcalAccount), calendar: str(m.props.gcalCalendar), eventId: str(m.props.gcalEventId) }
        : null;
      if (current?.account) pushed[m.id] = current;
      const sameTarget = !!current && !!target && current.account.toLowerCase() === target.account.toLowerCase() && current.calendar === target.calendar;

      if (current && !sameTarget) {
        // No longer in that calendar (tags, rules or start changed): remove it there.
        const r = current.account ? await google(current.account, (g) => g.deleteEvent(current.calendar, current.eventId)) : { ok: true as const };
        if (!r.ok) continue;
        delete pushed[m.id];
        await savePushed();
        await repo.update(m.id, { props: { gcalEventId: null, gcalAccount: null, gcalCalendar: null, gcalHash: null } });
        changed++;
      }
      if (!target || !event) continue;
      // Time zone and link differ between devices; hashing them would make devices rewrite each other's events.
      const hash = eventHash(toGoogleEvent(m, { timeZone: '', link: '', attendees })!);
      if (sameTarget && m.props.gcalHash === hash) continue;

      const r = await google(target.account, async (g) => {
        if (sameTarget) {
          try {
            await g.updateEvent(target.calendar, current!.eventId, event);
            return current!.eventId;
          } catch (e) {
            if (!(e instanceof GoogleNotFoundError)) throw e; // deleted in Google: create it again
          }
        }
        const id = googleEventId(m.id);
        try {
          return await g.insertEvent(target.calendar, { ...event, id });
        } catch (e) {
          // Created meanwhile by another device, or kept as cancelled by Google after a move away: take it over.
          if (!(e instanceof GoogleHttpError && e.status === 409)) throw e;
          await g.updateEvent(target.calendar, id, event);
          return id;
        }
      });
      if (!r.ok) continue;
      pushed[m.id] = { account: target.account, calendar: target.calendar, eventId: r.value };
      await savePushed();
      await repo.update(m.id, { props: { gcalEventId: r.value, gcalAccount: target.account, gcalCalendar: target.calendar, gcalHash: hash } });
      changed++;
    }
    await savePushed();
    if (failure) throw failure;
    return { waiting: [...waiting], changed };
  }
}
