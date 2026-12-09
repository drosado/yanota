import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CalendarPusher, eventHash, toGoogleEvent } from '../calendarPush';
import { calendarFor, calendarRulesFormat, NO_CALENDAR_RULES, type CalendarRules } from '../calendarRules';
import type { YanotaDB } from '../db';
import type { GoogleEvent } from '../google';
import { Repo } from '../repo';
import { SyncedFile } from '../syncedFile';
import { clock, freshDb } from './helpers';

const OPTS = { timeZone: 'Europe/Lisbon', link: 'https://app/o/m1', attendees: [] as string[] };
const meeting = (props: Record<string, unknown>, extra: Partial<{ title: string; body: string }> = {}) =>
  ({ id: 'm1', title: 'Standup', body: '', props: props as never, ...extra });

describe('toGoogleEvent', () => {
  it('a timed meeting keeps its wall-clock time in the user’s time zone; no end means one hour', () => {
    expect(toGoogleEvent(meeting({ start: '2026-12-31T23:30', location: 'Room 1' }), OPTS)).toEqual({
      summary: 'Standup',
      description: 'Open in yanota: https://app/o/m1',
      location: 'Room 1',
      start: { dateTime: '2026-12-31T23:30:00', timeZone: 'Europe/Lisbon' },
      end: { dateTime: '2027-01-01T00:30:00', timeZone: 'Europe/Lisbon' },
      extendedProperties: { private: { yanotaId: 'm1' } },
    });
    expect(toGoogleEvent(meeting({ start: '2026-12-10T09:00', end: '2026-12-10T10:15' }), OPTS)!.end).toEqual({ dateTime: '2026-12-10T10:15:00', timeZone: 'Europe/Lisbon' });
    expect(toGoogleEvent(meeting({ start: '2026-12-10T09:00', end: '2026-12-10T08:00' }), OPTS)!.end).toMatchObject({ dateTime: '2026-12-10T10:00:00' }); // end before start: ignored
  });

  it('a date-only meeting is an all-day event (Google’s end date is exclusive)', () => {
    expect(toGoogleEvent(meeting({ start: '2026-12-10' }), OPTS)).toMatchObject({ start: { date: '2026-12-10' }, end: { date: '2026-12-11' } });
    expect(toGoogleEvent(meeting({ start: '2026-12-31', end: '2027-01-02' }), OPTS)).toMatchObject({ end: { date: '2027-01-03' } });
  });

  it('describes attendees and the notes; no valid start means no event', () => {
    const e = toGoogleEvent(meeting({ start: '2026-12-10T09:00' }, { body: 'Agenda\n- budget', title: '' }), { ...OPTS, attendees: ['Ana', 'Rui'] });
    expect(e!.summary).toBe('Untitled');
    expect(e!.description).toBe('Attendees: Ana, Rui\n\nAgenda\n- budget\n\nOpen in yanota: https://app/o/m1');
    expect(toGoogleEvent(meeting({}), OPTS)).toBeNull();
    expect(toGoogleEvent(meeting({ start: 'tomorrow' }), OPTS)).toBeNull();
  });
});

describe('calendar rules', () => {
  const work = { account: 'me@work.example', calendar: 'team', calendarName: 'Team' };
  const home = { account: 'me@gmail.com', calendar: 'primary-id', calendarName: 'Me' };

  it('the first rule whose tag the meeting has wins, else the default', () => {
    const rules: CalendarRules = { rules: [{ tag: 'work', ...work }, { tag: 'family', ...home }], fallback: home };
    expect(calendarFor(rules, ['family', 'work'])).toEqual({ tag: 'work', ...work });
    expect(calendarFor(rules, ['other'])).toEqual(home);
    expect(calendarFor({ ...rules, fallback: null }, [])).toBeNull();
  });

  it('round-trips through the file; invalid entries are dropped', () => {
    const value: CalendarRules = { rules: [{ tag: 'work', ...work }], fallback: home };
    const text = calendarRulesFormat.serialize(value, '2026-12-10T10:00:00.000Z');
    expect(text).toContain('Settings → Meetings in Google Calendar');
    expect(calendarRulesFormat.parse(text)).toEqual({ value, updated: '2026-12-10T10:00:00.000Z' });
    const messy = '---\ndefault: { account: a@x }\nrules:\n  - { tag: t, account: a@x, calendar: c }\n  - { tag: t2 }\n  - junk\n---\n';
    expect(calendarRulesFormat.parse(messy).value).toEqual({ rules: [{ tag: 't', account: 'a@x', calendar: 'c', calendarName: 'c' }], fallback: null });
    expect(calendarRulesFormat.parse('nonsense')).toEqual({ value: NO_CALENDAR_RULES, updated: null });
  });
});

describe('SyncedFile', () => {
  const memory = () => {
    let saved: string | null = null;
    return { load: () => saved, save: (s: string) => void (saved = s) };
  };
  const file = (store = memory(), now = clock()) => new SyncedFile(calendarRulesFormat, store, now);
  const remote = (fallbackCalendar: string, updated: string) =>
    calendarRulesFormat.serialize({ rules: [], fallback: { account: 'a@x', calendar: fallbackCalendar, calendarName: fallbackCalendar } }, updated);

  it('a local change is uploaded with the revision last seen, and survives a reload', () => {
    const store = memory();
    const f = file(store);
    expect(f.outgoing()).toBeNull();
    f.update({ rules: [], fallback: { account: 'a@x', calendar: 'c1', calendarName: 'C1' } });
    expect(f.unsent).toBe(true);
    expect(f.outgoing()).toMatchObject({ baseRev: null });
    f.uploaded('r1');
    expect(f.unsent).toBe(false);
    const again = file(store);
    expect(again.value.fallback?.calendar).toBe('c1');
    expect(again.rev).toBe('r1');
  });

  it('the newer change wins; a change made during an upload stays pending', () => {
    const f = file(memory(), clock('2026-12-10T10:00:00.000Z'));
    f.update(NO_CALENDAR_RULES); // 10:00:01, unsent
    f.received(remote('older', '2026-12-10T09:00:00.000Z'), 'r1');
    expect(f.value).toEqual(NO_CALENDAR_RULES);
    expect(f.outgoing()).toMatchObject({ baseRev: 'r1' });
    f.update({ rules: [], fallback: { account: 'a@x', calendar: 'mine', calendarName: 'mine' } }); // changed during the upload
    f.uploaded('r2');
    expect(f.unsent).toBe(true);
    f.received(remote('newer', '2026-12-10T11:00:00.000Z'), 'r3');
    expect(f.value.fallback?.calendar).toBe('newer');
    expect(f.unsent).toBe(false);
  });

  it('a deleted file is uploaded again; corrupt stored state starts empty', () => {
    const store = memory();
    const f = file(store);
    f.update(NO_CALENDAR_RULES);
    f.outgoing();
    f.uploaded('r1');
    f.removed();
    expect(f.outgoing()).toMatchObject({ baseRev: null });
    store.save('{broken');
    expect(file(store).value).toEqual(NO_CALENDAR_RULES);
  });
});

/** Google Calendar behind fetch: token `tok-<email>` belongs to <email>; `expired` accounts get 401. */
function fakeCalendar() {
  const events = new Map<string, { calendar: string; account: string; event: GoogleEvent }>();
  const expired = new Set<string>();
  let n = 0;
  vi.stubGlobal('fetch', vi.fn(async (input: string, init: RequestInit = {}) => {
    const url = new URL(input);
    const account = (new Headers(init.headers).get('Authorization') ?? '').replace('Bearer tok-', '');
    if (expired.has(account)) return new Response('{}', { status: 401 });
    const [, calendar, id] = /^\/calendar\/v3\/calendars\/([^/]+)\/events(?:\/(.+))?$/.exec(url.pathname)!.map(decodeURIComponent);
    const ok = (body: unknown) => new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' } });
    if (init.method === 'POST') {
      const eventId = `ev${++n}`;
      events.set(eventId, { calendar, account, event: JSON.parse(String(init.body)) });
      return ok({ id: eventId });
    }
    const found = events.get(id);
    if (!found || found.calendar !== calendar || found.account !== account) return new Response('{}', { status: 404 });
    if (init.method === 'PUT') {
      found.event = JSON.parse(String(init.body));
      return ok({ id });
    }
    events.delete(id);
    return new Response(null, { status: 204 });
  }));
  /** The events as `account/calendar: title`, sorted. */
  const list = () => [...events.values()].map((e) => `${e.account}/${e.calendar}: ${e.event.summary}`).sort();
  return { events, expired, list };
}

describe('CalendarPusher', () => {
  let db: YanotaDB;
  let repo: Repo;
  let rules: CalendarRules;
  let google: ReturnType<typeof fakeCalendar>;
  const expiredCalls: string[] = [];
  const pusher = () =>
    new CalendarPusher({
      db,
      repo,
      rules: () => rules,
      token: (a) => (a === 'nobody@x' ? null : `tok-${a}`),
      expired: (a, t) => expiredCalls.push(`${a} ${t}`),
      link: (id) => `https://app/o/${id}`,
      timeZone: 'Europe/Lisbon',
    });
  const work = { account: 'me@work.example', calendar: 'team', calendarName: 'Team' };
  const home = { account: 'me@gmail.com', calendar: 'mine', calendarName: 'Mine' };

  beforeEach(() => {
    db = freshDb();
    repo = new Repo(db, clock());
    rules = { rules: [{ tag: 'tag-work', ...work }], fallback: home };
    google = fakeCalendar();
    expiredCalls.length = 0;
  });
  afterEach(() => vi.unstubAllGlobals());

  it('pushes each meeting to the calendar its tags choose, once; untimed meetings and other objects stay out', async () => {
    const a = await repo.create('meeting', 'Planning', { props: { start: '2026-12-10T09:00', tags: ['tag-work'] } });
    await repo.create('meeting', 'Dinner', { props: { start: '2026-12-11T20:00' } });
    await repo.create('meeting', 'Someday', {});
    await repo.create('task', 'Not a meeting', { props: { due: '2026-12-10' } });
    expect(await pusher().run()).toEqual({ waiting: [], changed: 2 });
    expect(google.list()).toEqual(['me@gmail.com/mine: Dinner', 'me@work.example/team: Planning']);
    expect((await repo.get(a.id))!.props).toMatchObject({ gcalAccount: 'me@work.example', gcalCalendar: 'team', gcalEventId: expect.any(String) });
    expect(await pusher().run()).toEqual({ waiting: [], changed: 0 }); // nothing changed since
  });

  it('an edit updates the event in place; a deleted meeting removes it', async () => {
    const m = await repo.create('meeting', 'Planning', { props: { start: '2026-12-10T09:00' } });
    await pusher().run();
    const id = (await repo.get(m.id))!.props.gcalEventId;
    await repo.update(m.id, { title: 'Planning (moved)', props: { start: '2026-12-10T10:00' } });
    expect((await pusher().run()).changed).toBe(1);
    expect(google.events.get(String(id))!.event).toMatchObject({ summary: 'Planning (moved)', start: { dateTime: '2026-12-10T10:00:00' } });
    await repo.remove(m.id);
    await pusher().run();
    expect(google.list()).toEqual([]);
  });

  it('changing the tag moves the event to the other calendar; removing the start or the default takes it out', async () => {
    const m = await repo.create('meeting', 'Review', { props: { start: '2026-12-10T09:00' } });
    await pusher().run();
    await repo.update(m.id, { props: { tags: ['tag-work'] } });
    await pusher().run();
    expect(google.list()).toEqual(['me@work.example/team: Review']);
    await repo.update(m.id, { props: { tags: [] } });
    rules = { ...rules, fallback: null };
    await pusher().run();
    expect(google.list()).toEqual([]);
    expect((await repo.get(m.id))!.props.gcalEventId).toBeNull();
  });

  it('an event deleted in Google Calendar is created again on the next change', async () => {
    const m = await repo.create('meeting', 'Sync', { props: { start: '2026-12-10T09:00' } });
    await pusher().run();
    google.events.clear();
    await repo.update(m.id, { title: 'Sync 2' });
    await pusher().run();
    expect(google.list()).toEqual(['me@gmail.com/mine: Sync 2']);
  });

  it('meetings for a disconnected or expired account wait, and are pushed after it reconnects', async () => {
    rules = { rules: [], fallback: { account: 'nobody@x', calendar: 'c', calendarName: 'C' } };
    await repo.create('meeting', 'Later', { props: { start: '2026-12-10T09:00' } });
    expect(await pusher().run()).toEqual({ waiting: ['nobody@x'], changed: 0 });
    rules = { rules: [], fallback: home };
    google.expired.add('me@gmail.com');
    expect(await pusher().run()).toEqual({ waiting: ['me@gmail.com'], changed: 0 });
    expect(expiredCalls).toEqual(['me@gmail.com tok-me@gmail.com']);
    google.expired.clear();
    expect(await pusher().run()).toEqual({ waiting: [], changed: 1 });
  });

  it('another device learns of a pushed event from the meeting itself and does not push it twice', async () => {
    await repo.create('meeting', 'Shared', { props: { start: '2026-12-10T09:00' } });
    await pusher().run();
    const otherDb = freshDb();
    await otherDb.objects.bulkPut(await db.objects.toArray()); // the synced files, as another device sees them
    const other = new CalendarPusher({ db: otherDb, repo: new Repo(otherDb, clock()), rules: () => rules, token: (a) => `tok-${a}`, expired: () => {}, link: (id) => `https://app/o/${id}`, timeZone: 'Europe/Lisbon' });
    expect((await other.run()).changed).toBe(0);
    expect(google.list()).toEqual(['me@gmail.com/mine: Shared']);
  });

  it('a device that learned of an event from the synced meeting removes it when the meeting is deleted elsewhere', async () => {
    const m = await repo.create('meeting', 'Gone soon', { props: { start: '2026-12-10T09:00' } });
    await pusher().run();
    const otherDb = freshDb();
    await otherDb.objects.bulkPut(await db.objects.toArray());
    const other = new CalendarPusher({ db: otherDb, repo: new Repo(otherDb, clock()), rules: () => rules, token: (a) => `tok-${a}`, expired: () => {}, link: (id) => `https://app/o/${id}`, timeZone: 'Europe/Lisbon' });
    await other.run(); // learns of the event
    await otherDb.objects.delete(m.id); // the deletion arrives through sync (this device never pushed it)
    await other.run();
    expect(google.list()).toEqual([]);
  });

  it('concurrent runs share one pass, so nothing is created twice', async () => {
    await repo.create('meeting', 'Once', { props: { start: '2026-12-10T09:00' } });
    const p = pusher();
    await Promise.all([p.run(), p.run(), p.run()]);
    expect(google.list()).toEqual(['me@gmail.com/mine: Once']);
  });

  it('the hash changes with what Google would show, not with sync bookkeeping', () => {
    const e = toGoogleEvent(meeting({ start: '2026-12-10T09:00' }), OPTS)!;
    expect(eventHash(e)).toBe(eventHash(toGoogleEvent(meeting({ start: '2026-12-10T09:00', gcalEventId: 'x', gcalHash: 'y' }), OPTS)!));
    expect(eventHash(e)).not.toBe(eventHash({ ...e, summary: 'Other' }));
  });
});
