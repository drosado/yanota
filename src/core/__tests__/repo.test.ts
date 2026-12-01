import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { YanotaDB } from '../db';
import { formatDailyTitle, Repo, todayISO } from '../repo';
import { clock, freshDb } from './helpers';

let db: YanotaDB;
let repo: Repo;
beforeEach(() => {
  db = freshDb();
  repo = new Repo(db, clock());
});

describe('Repo.create', () => {
  it('creates a dirty, never-uploaded object with type defaults', async () => {
    const t = await repo.create('task', 'Call Anna');
    expect(t).toMatchObject({ type: 'task', title: 'Call Anna', props: { status: 'todo' }, body: '' });
    expect(t.id).toMatch(/^[0-9A-Z]{26}$/);
    expect(t.created).toBe(t.updated);
    const row = await db.objects.get(t.id);
    expect(row).toMatchObject({ dirty: 1, deleted: 0, remoteRev: null, version: 1, path: `tasks/${t.id}.md` });
  });

  it('lets init props override defaults, and accepts an explicit id and body', async () => {
    const t = await repo.create('task', 'x', { id: 'T1', props: { status: 'doing', due: '2026-12-01' }, body: 'hi' });
    expect(t).toMatchObject({ id: 'T1', props: { status: 'doing', due: '2026-12-01' }, body: 'hi' });
  });

  it('indexes links and calendar dates', async () => {
    const m = await repo.create('meeting', 'Sync', {
      props: { start: '2026-12-02T10:00', attendees: ['P1', 'P2'] },
      body: 'see [plan](yanota:N1)',
    });
    const row = await db.objects.get(m.id);
    expect(row!.links.sort()).toEqual(['N1', 'P1', 'P2']);
    expect(row!.calDates).toEqual(['2026-12-02']);
  });
});

describe('Repo.update', () => {
  it('merges props, keeps created, bumps updated and version, keeps sync state', async () => {
    const t = await repo.create('task', 'x', { props: { due: '2026-12-01' } });
    await db.objects.update(t.id, { remoteRev: 'r9', dirty: 0 });
    const u = await repo.update(t.id, { props: { status: 'done' }, body: 'b' });
    expect(u).toMatchObject({ title: 'x', body: 'b', props: { status: 'done', due: '2026-12-01' }, created: t.created });
    expect(u!.updated > t.updated).toBe(true);
    const row = await db.objects.get(t.id);
    expect(row).toMatchObject({ version: 2, dirty: 1, remoteRev: 'r9' });
  });

  it('re-indexes links when the body changes', async () => {
    const n = await repo.create('note', 'n', { body: '[a](yanota:A)' });
    await repo.update(n.id, { body: '[b](yanota:B)' });
    expect((await db.objects.get(n.id))!.links).toEqual(['B']);
  });

  it('keeps the original path even if the derived path would differ', async () => {
    const n = await repo.create('note', 'n');
    await db.objects.update(n.id, { path: 'Notes/Imported.md' });
    await repo.update(n.id, { title: 'renamed' });
    expect((await db.objects.get(n.id))!.path).toBe('Notes/Imported.md');
  });

  it('ignores missing and deleted objects without notifying', async () => {
    const spy = vi.fn();
    const n = await repo.create('note', 'n');
    await db.objects.update(n.id, { deleted: 1 });
    repo.onChange(spy);
    expect(await repo.update('nope', { title: 'x' })).toBeUndefined();
    expect(await repo.update(n.id, { title: 'x' })).toBeUndefined();
    expect(spy).not.toHaveBeenCalled();
  });
});

describe('Repo.remove / get', () => {
  it('hard-deletes objects that were never uploaded', async () => {
    const n = await repo.create('note', 'n');
    await repo.remove(n.id);
    expect(await db.objects.get(n.id)).toBeUndefined();
  });

  it('tombstones uploaded objects so the remote delete can be pushed', async () => {
    const n = await repo.create('note', 'n');
    await db.objects.update(n.id, { remoteRev: 'r1', dirty: 0 });
    await repo.remove(n.id);
    expect(await db.objects.get(n.id)).toMatchObject({ deleted: 1, dirty: 1, version: 2 });
    expect(await repo.get(n.id)).toBeUndefined();
  });

  it('is a no-op for unknown ids', async () => {
    const spy = vi.fn();
    repo.onChange(spy);
    await repo.remove('nope');
    expect(spy).not.toHaveBeenCalled();
  });
});

describe('Repo.onChange', () => {
  it('notifies on create/update/remove and can unsubscribe', async () => {
    const spy = vi.fn();
    const off = repo.onChange(spy);
    const n = await repo.create('note', 'n');
    await repo.update(n.id, { title: 'm' });
    await repo.remove(n.id);
    expect(spy).toHaveBeenCalledTimes(3);
    off();
    await repo.create('note', 'o');
    expect(spy).toHaveBeenCalledTimes(3);
  });
});

describe('Repo.daily', () => {
  it('creates the daily note for a date once, then returns it', async () => {
    const d = await repo.daily('2026-11-27');
    expect(d).toMatchObject({ id: 'daily-2026-11-27', type: 'daily', props: { date: '2026-11-27' }, title: 'Friday, 27 November 2026' });
    await repo.update(d.id, { body: 'notes' });
    expect((await repo.daily('2026-11-27')).body).toBe('notes');
    expect(await db.objects.count()).toBe(1);
    expect((await db.objects.get(d.id))!.path).toBe('daily/2026-11-27.md');
  });
});

describe('date helpers', () => {
  it('todayISO formats the local date with zero padding', () => {
    expect(todayISO(new Date(2026, 0, 5, 23, 59))).toBe('2026-01-05');
  });
  it('formatDailyTitle is a long English date', () => {
    expect(formatDailyTitle('2026-01-05')).toBe('Monday, 5 January 2026');
  });
});
