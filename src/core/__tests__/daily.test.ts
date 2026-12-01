import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { YanotaDB } from '../db';
import { parseObject } from '../markdown';
import { dailyDate, formatDailyTitle, isEmptyDaily, Repo, virtualDaily } from '../repo';
import { MemoryStorage } from '../storage/memory';
import { ConflictError } from '../storage/types';
import { objectPath } from '../types';
import { clock, device, freshDb } from './helpers';

let db: YanotaDB;
let repo: Repo;
beforeEach(() => {
  db = freshDb();
  repo = new Repo(db, clock());
});

const D = '2026-11-27';
const ID = `daily-${D}`;
const daily = (over: Partial<{ title: string; body: string; props: Record<string, unknown> }> = {}) => ({
  type: 'daily',
  title: formatDailyTitle(D),
  body: '',
  props: { date: D },
  ...over,
} as Parameters<typeof isEmptyDaily>[0]);

describe('daily helpers', () => {
  it('dailyDate extracts the date only from daily ids', () => {
    expect(dailyDate(ID)).toBe(D);
    expect(dailyDate('daily-2026-1-1')).toBeUndefined();
    expect(dailyDate('01JD8X')).toBeUndefined();
  });

  it('isEmptyDaily: no text, no tags, default title', () => {
    expect(isEmptyDaily(daily())).toBe(true);
    expect(isEmptyDaily(daily({ body: '  \n\n ' }))).toBe(true);
    expect(isEmptyDaily(daily({ title: '' }))).toBe(true);
    expect(isEmptyDaily(daily({ props: { date: D, tags: [] } }))).toBe(true);
    expect(isEmptyDaily(daily({ body: 'x' }))).toBe(false);
    expect(isEmptyDaily(daily({ props: { date: D, tags: ['T'] } }))).toBe(false);
    expect(isEmptyDaily(daily({ title: 'Big day' }))).toBe(false);
    expect(isEmptyDaily({ ...daily(), type: 'note' })).toBe(false);
  });

  it('virtualDaily is the unsaved note for a date', () => {
    const v = virtualDaily(D);
    expect(v).toMatchObject({ id: ID, type: 'daily', title: 'Friday, 27 November 2026', props: { date: D }, body: '' });
    expect(objectPath(v)).toBe(`daily/${D}.md`);
    expect(isEmptyDaily(v)).toBe(true);
  });
});

describe('daily notes are created by their first edit', () => {
  it('update on a missing daily note creates it, then applies the patch', async () => {
    const spy = vi.fn();
    repo.onChange(spy);
    const u = await repo.update(ID, { body: 'first words' });
    expect(u).toMatchObject({ id: ID, type: 'daily', title: formatDailyTitle(D), props: { date: D }, body: 'first words' });
    expect(await db.objects.get(ID)).toMatchObject({ dirty: 1, remoteRev: null, path: `daily/${D}.md`, calDates: [D] });
    expect(await db.objects.count()).toBe(1);
    expect(spy).toHaveBeenCalled();
  });

  it('update on a missing non-daily object still does nothing', async () => {
    expect(await repo.update('01NOTHING', { body: 'x' })).toBeUndefined();
    expect(await db.objects.count()).toBe(0);
  });

  it('editing again after a cleanup revives the note and keeps its remote revision', async () => {
    await repo.update(ID, { body: 'x' });
    await db.objects.update(ID, { remoteRev: 'r5', dirty: 0 });
    await repo.update(ID, { body: '' });
    await repo.removeIfEmptyDaily(ID); // tombstone, delete not pushed yet
    const before = (await db.objects.get(ID))!;
    expect(before.deleted).toBe(1);
    await repo.update(ID, { body: 'back again' });
    const after = (await db.objects.get(ID))!;
    expect(after).toMatchObject({ deleted: 0, dirty: 1, remoteRev: 'r5', body: 'back again' });
    expect(after.version).toBeGreaterThan(before.version);
  });
});

describe('cleaning up empty daily notes', () => {
  it('removeIfEmptyDaily deletes only empty daily notes', async () => {
    await repo.daily(D);
    expect(await repo.removeIfEmptyDaily(ID)).toBe(true);
    expect(await db.objects.get(ID)).toBeUndefined(); // never uploaded: gone outright

    await repo.update(ID, { body: 'keep' });
    expect(await repo.removeIfEmptyDaily(ID)).toBe(false);
    const n = await repo.create('note', '');
    expect(await repo.removeIfEmptyDaily(n.id)).toBe(false);
    expect(await repo.removeIfEmptyDaily('daily-2000-01-01')).toBe(false);
  });

  it('an edit that lands while the cleanup runs is kept', async () => {
    await repo.daily(D);
    await Promise.all([repo.removeIfEmptyDaily(ID), repo.update(ID, { body: 'typed while leaving' })]);
    expect((await repo.get(ID))?.body).toBe('typed while leaving');
  });

  it('a synced empty daily note becomes a tombstone (remote delete pending)', async () => {
    await repo.daily(D);
    await db.objects.update(ID, { remoteRev: 'r1', dirty: 0 });
    await repo.removeIfEmptyDaily(ID);
    expect(await db.objects.get(ID)).toMatchObject({ deleted: 1, dirty: 1 });
  });

  it('removeEmptyDailies sweeps all empty ones except the given id', async () => {
    for (const d of ['2026-11-01', '2026-11-02', '2026-11-03']) await repo.daily(d);
    await repo.update('daily-2026-11-02', { body: 'content' });
    await repo.daily(D);
    expect(await repo.removeEmptyDailies(ID)).toBe(2);
    expect((await db.objects.toArray()).map((o) => o.id).sort()).toEqual(['daily-2026-11-02', ID]);
    expect(await repo.removeEmptyDailies()).toBe(1);
  });
});

describe('conditional remote deletes', () => {
  it('MemoryStorage.remove checks the expected revision', async () => {
    const remote = new MemoryStorage();
    remote.externalWrite('a.md', 'x');
    const rev = remote.files.get('a.md')!.rev;
    await expect(remote.remove('a.md', 'stale')).rejects.toBeInstanceOf(ConflictError);
    expect(remote.files.has('a.md')).toBe(true);
    await remote.remove('a.md', rev);
    expect(remote.files.has('a.md')).toBe(false);
    await expect(remote.remove('a.md', rev)).resolves.toBeUndefined(); // already gone
  });

  it('a stale empty copy cleaned up on one device never deletes what another device wrote', async () => {
    const remote = new MemoryStorage();
    const a = device(remote);
    const b = device(remote);
    await a.repo.daily(D); // old behaviour: empty note created on open
    await a.sync.sync();
    await b.sync.sync();
    expect(await a.repo.removeEmptyDailies()).toBe(1);

    // B's edit lands after A's pull and before A's push, so A pushes the delete of a revision
    // that is no longer current.
    const pull = a.sync.pull.bind(a.sync);
    vi.spyOn(a.sync, 'pull').mockImplementationOnce(async () => {
      await pull();
      await b.repo.update(ID, { body: 'written on b' });
      await b.sync.sync();
    });
    await a.sync.sync();

    expect(parseObject(remote.files.get(`daily/${D}.md`)!.content, '').body).toBe('written on b\n');
    expect((await a.repo.get(ID))?.body).toBe('written on b\n');
  });

  it('an unchanged empty daily note is deleted remotely', async () => {
    const remote = new MemoryStorage();
    const a = device(remote);
    await a.repo.daily(D);
    await a.sync.sync();
    await a.repo.removeEmptyDailies();
    await a.sync.sync();
    expect(remote.files.has(`daily/${D}.md`)).toBe(false);
    expect(await a.db.objects.count()).toBe(0);
  });

  it('a note revived while its delete is being pushed is kept and re-uploaded', async () => {
    const remote = new MemoryStorage();
    const a = device(remote);
    await a.repo.update(ID, { body: 'v1' });
    await a.sync.sync();
    await a.repo.update(ID, { body: '' });
    await a.repo.removeIfEmptyDaily(ID);

    const remove = remote.remove.bind(remote);
    remote.remove = async (...args) => {
      await remove(...args);
      await a.repo.update(ID, { body: 'typed during the delete' });
    };
    await a.sync.sync();
    remote.remove = remove;
    expect(await a.db.objects.get(ID)).toMatchObject({ deleted: 0, body: 'typed during the delete' });
    await a.sync.sync();
    expect(remote.files.get(`daily/${D}.md`)!.content).toContain('typed during the delete');
  });
});

describe('daily notes in sync conflicts', () => {
  it('a renamed or tagged daily note with no text is not discarded for the remote one', async () => {
    const remote = new MemoryStorage();
    const a = device(remote);
    const b = device(remote);
    await a.repo.update(ID, { body: 'v1' });
    await a.sync.sync();
    await b.sync.sync();

    await a.repo.update(ID, { body: '', title: 'Launch day' }); // renamed, text cleared
    await b.repo.update(ID, { body: 'written on b' });
    await b.sync.sync();
    await a.sync.sync();

    const all = await a.db.objects.toArray();
    expect(all.find((o) => o.id === ID)).toMatchObject({ title: 'Launch day' });
    expect(all.find((o) => o.title.includes('conflicted copy'))?.body).toBe('written on b\n');
  });

  it('a daily note that is really empty is replaced by the remote one, without a conflicted copy', async () => {
    const remote = new MemoryStorage();
    const a = device(remote);
    const b = device(remote);
    await a.repo.update(ID, { body: 'v1' });
    await a.sync.sync();
    await b.sync.sync();
    await a.repo.update(ID, { body: '' });
    await b.repo.update(ID, { body: 'written on b' });
    await b.sync.sync();
    await a.sync.sync();
    expect(await a.db.objects.count()).toBe(1);
    expect((await a.repo.get(ID))?.body).toBe('written on b\n');
  });
});
