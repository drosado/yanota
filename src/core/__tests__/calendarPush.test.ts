import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CalendarPusher, eventHash, meetingCalendarState, toGoogleEvent } from '../calendarPush';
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
      status: 'confirmed',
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

  it('another account forgets the revision but keeps a value to upload there', () => {
    const f = file();
    f.update({ rules: [], fallback: { account: 'a@x', calendar: 'c1', calendarName: 'C1' } });
    f.uploaded('r1');
    f.reset();
    expect(f.rev).toBeNull();
    expect(f.outgoing()).toMatchObject({ baseRev: null });
    expect(file().unsent).toBe(false);
    const empty = file();
    empty.reset();
    expect(empty.unsent).toBe(false);
  });

  it('stored state with fields of the wrong type keeps only what is valid', () => {
    const store = memory();
    store.save(JSON.stringify({ value: { rules: 'nope', fallback: { account: 'a@x', calendar: 'c' } }, updated: null, rev: 7, dirty: 'yes' }));
    const f = file(store);
    expect(f.value).toEqual({ rules: [], fallback: { account: 'a@x', calendar: 'c', calendarName: 'c' } });
    expect(f.rev).toBeNull();
    expect(f.unsent).toBe(false);
    store.save(JSON.stringify({ value: NO_CALENDAR_RULES }));
    expect(file(store).value).toEqual(NO_CALENDAR_RULES);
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

/**
 * Google Calendar behind fetch: token `tok-<email>` belongs to <email>; `expired` accounts get 401.
 * Like Google, a deleted event is kept as cancelled, and its id stays taken in that calendar.
 */
function fakeCalendar() {
  const events = new Map<string, { calendar: string; account: string; event: GoogleEvent }>();
  const expired = new Set<string>();
  let n = 0;
  const key = (account: string, calendar: string, id: string) => `${account}/${calendar}/${id}`;
  vi.stubGlobal('fetch', vi.fn(async (input: string, init: RequestInit = {}) => {
    const url = new URL(input);
    const account = (new Headers(init.headers).get('Authorization') ?? '').replace('Bearer tok-', '');
    if (expired.has(account)) return new Response('{}', { status: 401 });
    const [, calendar, id] = /^\/calendar\/v3\/calendars\/([^/]+)\/events(?:\/(.+))?$/.exec(url.pathname)!.map(decodeURIComponent);
    const ok = (body: unknown) => new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' } });
    if (init.method === 'POST') {
      const event = JSON.parse(String(init.body)) as GoogleEvent;
      const eventId = event.id ?? `ev${++n}`;
      if (events.has(key(account, calendar, eventId))) return new Response('{}', { status: 409 });
      events.set(key(account, calendar, eventId), { calendar, account, event });
      return ok({ id: eventId });
    }
    const found = events.get(key(account, calendar, id));
    if (!found) return new Response('{}', { status: 404 });
    if (init.method === 'PUT') {
      found.event = JSON.parse(String(init.body));
      return ok({ id });
    }
    if ((found.event.status as string) === 'cancelled') return new Response('{}', { status: 410 });
    found.event = { ...found.event, status: 'cancelled' as never };
    return new Response(null, { status: 204 });
  }));
  const live = () => [...events.values()].filter((e) => (e.event.status as string) !== 'cancelled');
  /** The live events as `account/calendar: title`, sorted. */
  const list = () => live().map((e) => `${e.account}/${e.calendar}: ${e.event.summary}`).sort();
  /** The live event with this id, in any calendar. */
  const find = (id: unknown) => live().find((e) => events.get(key(e.account, e.calendar, String(id))) === e);
  return { events, expired, list, find };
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
    expect(google.find(id)!.event).toMatchObject({ summary: 'Planning (moved)', start: { dateTime: '2026-12-10T10:00:00' } });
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

  it('a failing calendar does not stop the other meetings; the error is reported after the pass', async () => {
    rules = { rules: [{ tag: 'tag-work', account: work.account, calendar: 'gone', calendarName: 'Gone' }], fallback: home };
    const real = fetch;
    vi.stubGlobal('fetch', vi.fn((input: string, init?: RequestInit) =>
      input.includes('/calendars/gone/') ? Promise.resolve(new Response('{}', { status: 404 })) : real(input, init)));
    await repo.create('meeting', 'Broken', { props: { start: '2026-12-10T09:00', tags: ['tag-work'] } });
    await repo.create('meeting', 'Fine', { props: { start: '2026-12-11T09:00' } });
    await expect(pusher().run()).rejects.toThrow('404');
    expect(google.list()).toEqual(['me@gmail.com/mine: Fine']);
  });

  it('a device in another time zone or at another address does not rewrite the event', async () => {
    await repo.create('meeting', 'Shared', { props: { start: '2026-12-10T09:00' } });
    await pusher().run();
    const otherDb = freshDb();
    await otherDb.objects.bulkPut(await db.objects.toArray());
    const other = new CalendarPusher({ db: otherDb, repo: new Repo(otherDb, clock()), rules: () => rules, token: (a) => `tok-${a}`, expired: () => {}, link: (id) => `http://localhost:5173/o/${id}`, timeZone: 'America/New_York' });
    expect((await other.run()).changed).toBe(0);
  });

  it('an account not connected on this device is not reported as waiting', async () => {
    rules = { rules: [], fallback: { account: 'nobody@x', calendar: 'c', calendarName: 'C' } };
    await repo.create('meeting', 'Elsewhere', { props: { start: '2026-12-10T09:00' } });
    const p = new CalendarPusher({ db, repo, rules: () => rules, token: () => null, connected: () => false, expired: () => {}, link: (id) => id, timeZone: 'Europe/Lisbon' });
    expect(await p.run()).toEqual({ waiting: [], changed: 0 });
  });

  it('the event of a deleted meeting is removed once its account is back, not forgotten', async () => {
    const m = await repo.create('meeting', 'Cancelled', { props: { start: '2026-12-10T09:00' } });
    await pusher().run();
    await repo.remove(m.id);
    google.expired.add('me@gmail.com');
    expect((await pusher().run()).waiting).toEqual(['me@gmail.com']);
    expect(google.list()).toEqual(['me@gmail.com/mine: Cancelled']);
    google.expired.clear();
    await pusher().run();
    expect(google.list()).toEqual([]);
  });

  it('a move whose old calendar cannot be reached waits, keeping the old event, so nothing is left behind', async () => {
    const m = await repo.create('meeting', 'Moving', { props: { start: '2026-12-10T09:00' } });
    await pusher().run();
    await repo.update(m.id, { props: { tags: ['tag-work'] } });
    google.expired.add('me@gmail.com');
    await pusher().run();
    expect(google.list()).toEqual(['me@gmail.com/mine: Moving']);
    expect((await repo.get(m.id))!.props.gcalAccount).toBe('me@gmail.com');
    google.expired.clear();
    await pusher().run();
    expect(google.list()).toEqual(['me@work.example/team: Moving']);
  });

  it('the hash changes with what Google would show, not with sync bookkeeping', () => {
    const e = toGoogleEvent(meeting({ start: '2026-12-10T09:00' }), OPTS)!;
    expect(eventHash(e)).toBe(eventHash(toGoogleEvent(meeting({ start: '2026-12-10T09:00', gcalEventId: 'x', gcalHash: 'y' }), OPTS)!));
    expect(eventHash(e)).not.toBe(eventHash({ ...e, summary: 'Other' }));
  });

  it('two devices pushing the same meeting before either has synced create one event, not two', async () => {
    await repo.create('meeting', 'Race', { props: { start: '2026-12-10T09:00' } });
    const otherDb = freshDb();
    await otherDb.objects.bulkPut(await db.objects.toArray()); // neither has pushed yet
    const other = new CalendarPusher({ db: otherDb, repo: new Repo(otherDb, clock()), rules: () => rules, token: (a) => `tok-${a}`, expired: () => {}, link: (id) => `https://app/o/${id}`, timeZone: 'Europe/Lisbon' });
    await Promise.all([pusher().run(), other.run()]);
    expect(google.list()).toEqual(['me@gmail.com/mine: Race']);
  });

  it('moving a meeting away and back restores its event (Google keeps the deleted one as cancelled)', async () => {
    const m = await repo.create('meeting', 'Back', { props: { start: '2026-12-10T09:00' } });
    await pusher().run();
    await repo.update(m.id, { props: { tags: ['tag-work'] } });
    await pusher().run();
    await repo.update(m.id, { props: { tags: [] } });
    await pusher().run();
    expect(google.list()).toEqual(['me@gmail.com/mine: Back']);
  });

  it('meetingCalendarState says what the push does with a meeting', async () => {
    const valid = () => 'valid' as const;
    const m = await repo.create('meeting', 'State', { props: { start: '2026-12-10T09:00', tags: ['tag-work'] } });
    const get = async () => (await repo.get(m.id))!;
    expect(meetingCalendarState(await get(), rules, [], valid)).toEqual({ kind: 'pending', target: { tag: 'tag-work', ...work } });
    expect(meetingCalendarState(await get(), rules, [], () => 'expired').kind).toBe('waiting');
    expect(meetingCalendarState(await get(), rules, [], () => 'absent').kind).toBe('not-connected');
    await pusher().run();
    expect(meetingCalendarState(await get(), rules, [], valid).kind).toBe('synced');
    await repo.update(m.id, { title: 'State 2' }); // edited, not pushed yet
    expect(meetingCalendarState(await get(), rules, [], valid).kind).toBe('pending');
    await repo.update(m.id, { props: { tags: [] } });
    expect(meetingCalendarState(await get(), rules, [], valid)).toEqual({ kind: 'pending', target: home }); // moves to the default
    expect(meetingCalendarState(await get(), { ...rules, fallback: null }, [], valid).kind).toBe('no-calendar');
    await repo.update(m.id, { props: { start: null } });
    expect(meetingCalendarState(await get(), rules, [], valid).kind).toBe('no-start');
  });
});
