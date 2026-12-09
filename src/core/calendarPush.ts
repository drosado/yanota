/**
 * Pushes meetings to Google Calendar (yanota → Google only): each meeting with a start goes to the
 * calendar its tags select (`calendarFor`). Where a meeting was pushed is kept in its own hidden
 * fields (`gcalAccount`, `gcalCalendar`, `gcalEventId`, `gcalHash`), so every device knows about
 * the event; a per-device list of pushed events lets a deleted meeting's event be removed.
 */
import { calendarFor, type CalendarRules } from './calendarRules';
import type { StoredObject, YanotaDB } from './db';
import { GoogleCalendarApi, GoogleNotFoundError, type GoogleEvent } from './google';
import type { Repo } from './repo';
import { AuthError } from './storage/types';

const PUSHED_KEY = 'gcal.pushed';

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

/** A short, stable hash of the event yanota would write (FNV-1a over its JSON). */
export function eventHash(e: GoogleEvent): string {
  let h = 0x811c9dc5;
  for (const c of JSON.stringify(e)) h = Math.imul(h ^ c.charCodeAt(0), 0x01000193) >>> 0;
  return h.toString(36);
}

export interface CalendarPushDeps {
  db: YanotaDB;
  repo: Repo;
  rules: () => CalendarRules;
  /** A valid access token for the account, or null when it is not connected or has expired. */
  token: (account: string) => string | null;
  /** Called with the token Google rejected. */
  expired: (account: string, token: string) => void;
  link: (id: string) => string;
  timeZone: string;
}

const str = (v: unknown) => (typeof v === 'string' ? v : '');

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
    const pushed = ((await db.meta.get(PUSHED_KEY))?.value ?? {}) as Record<string, Pushed>;
    const savePushed = () => db.meta.put({ key: PUSHED_KEY, value: pushed });

    /** The API for an account, or null (the account is then reported as waiting). */
    const api = (account: string) => {
      const t = this.deps.token(account);
      if (!t) waiting.add(account);
      return t ? { g: new GoogleCalendarApi(t), t } : null;
    };
    /** Runs a Google call; a rejected token marks the account expired and waiting. */
    const google = async <T>(account: string, call: (g: GoogleCalendarApi) => Promise<T>): Promise<{ ok: true; value: T } | { ok: false }> => {
      const a = api(account);
      if (!a) return { ok: false };
      try {
        return { ok: true, value: await call(a.g) };
      } catch (e) {
        if (!(e instanceof AuthError)) throw e;
        this.deps.expired(account, a.t);
        waiting.add(account);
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
      const hash = eventHash(event);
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
        return g.insertEvent(target.calendar, event);
      });
      if (!r.ok) continue;
      pushed[m.id] = { account: target.account, calendar: target.calendar, eventId: r.value };
      await savePushed();
      await repo.update(m.id, { props: { gcalEventId: r.value, gcalAccount: target.account, gcalCalendar: target.calendar, gcalHash: hash } });
      changed++;
    }
    await savePushed();
    return { waiting: [...waiting], changed };
  }
}
