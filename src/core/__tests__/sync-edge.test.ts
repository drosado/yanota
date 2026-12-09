import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getMeta } from '../db';
import { parseObject, serializeObject } from '../markdown';
import { MemoryStorage } from '../storage/memory';
import { AuthError } from '../storage/types';
import { SyncEngine, type SyncStatus } from '../sync';
import { device } from './helpers';

let remote: MemoryStorage;
beforeEach(() => {
  remote = new MemoryStorage();
});

const file = (id: string, type: string, title: string, body = '', extra = '') =>
  `---\nid: ${id}\ntype: ${type}\ntitle: ${title}\n${extra}---\n${body}`;

describe('pull races', () => {
  it('does not lose a local edit made while the remote version is downloading', async () => {
    const a = device(remote);
    const n = await a.repo.create('note', 'n');
    await a.sync.sync();
    remote.externalWrite(`notes/${n.id}.md`, file(n.id, 'note', 'n', 'remote edit\n'));

    const read = remote.read.bind(remote);
    remote.read = async (p) => {
      const r = await read(p);
      await a.repo.update(n.id, { body: 'typed during download' }); // user keeps typing
      return r;
    };
    await a.sync.sync();
    remote.read = read;

    const bodies = (await a.db.objects.toArray()).map((o) => o.body.trim()).sort();
    expect(bodies).toEqual(['remote edit', 'typed during download']);
  });
});

describe('deletions crossing edits', () => {
  it('edited here, deleted there: the edit survives and is re-created remotely', async () => {
    const a = device(remote);
    const n = await a.repo.create('note', 'n');
    await a.sync.sync();
    await a.repo.update(n.id, { body: 'keep me' });
    await remote.remove(`notes/${n.id}.md`);
    await a.sync.sync();
    expect(remote.files.get(`notes/${n.id}.md`)?.content).toContain('keep me');
    expect(await a.db.objects.get(n.id)).toMatchObject({ dirty: 0 });
  });

  it('deleted here, edited there: the remote edit wins and the object comes back', async () => {
    const a = device(remote);
    const n = await a.repo.create('note', 'n');
    await a.sync.sync();
    await a.repo.remove(n.id);
    remote.externalWrite(`notes/${n.id}.md`, file(n.id, 'note', 'n', 'edited elsewhere\n'));
    await a.sync.sync();
    expect((await a.repo.get(n.id))?.body).toBe('edited elsewhere\n');
    expect(remote.files.has(`notes/${n.id}.md`)).toBe(true);
  });

  it('a tombstone whose remote file is already gone is just purged', async () => {
    const a = device(remote);
    const n = await a.repo.create('note', 'n');
    await a.sync.sync();
    await a.repo.remove(n.id);
    await remote.remove(`notes/${n.id}.md`);
    await a.sync.sync();
    expect(await a.db.objects.count()).toBe(0);
  });

  it('a folder deleted remotely removes the objects in it, keeps unsynced edits, and leaves similar folders alone', async () => {
    const a = device(remote);
    const kept = await a.repo.create('note', 'edited here');
    const gone = await a.repo.create('note', 'gone');
    await a.sync.sync();
    remote.externalWrite('notes-old/x.md', file('x', 'note', 'other folder'));
    await a.sync.sync();
    await a.repo.update(kept.id, { body: 'keep me' });
    remote.removeFolder('Notes');
    await a.sync.sync();
    expect(await a.repo.get(gone.id)).toBeUndefined();
    expect((await a.repo.get(kept.id))?.body).toBe('keep me');
    expect(remote.files.get(`notes/${kept.id}.md`)?.content).toContain('keep me');
    expect(await a.repo.get('x')).toBeDefined();
  });

  it('ignores remote deletions of files it never had', async () => {
    const a = device(remote);
    await a.sync.sync();
    remote.externalWrite('notes/x.md', 'x');
    await remote.remove('notes/x.md');
    await a.sync.sync();
    expect(await a.db.objects.count()).toBe(0);
  });
});

describe('full listings and cursors', () => {
  it('stores the cursor and asks only for changes afterwards', async () => {
    const a = device(remote);
    const list = vi.spyOn(remote, 'list');
    await a.sync.sync();
    expect(list).toHaveBeenLastCalledWith(undefined);
    const cursor = await getMeta<string>(a.db, 'sync.cursor.memory');
    expect(cursor).toBeDefined();
    await a.sync.sync();
    expect(list).toHaveBeenLastCalledWith(cursor);
  });

  it('on a full listing, removes clean objects missing remotely but keeps unsynced ones', async () => {
    const a = device(remote);
    const gone = await a.repo.create('note', 'gone');
    const kept = await a.repo.create('note', 'kept');
    await a.sync.sync();
    const unsynced = await a.repo.create('note', 'unsynced');
    await a.repo.update(kept.id, { body: 'dirty' });
    remote.files.delete(`notes/${gone.id}.md`);
    remote.files.delete(`notes/${kept.id}.md`);
    vi.spyOn(remote, 'list').mockImplementationOnce(() => MemoryStorage.prototype.list.call(remote, undefined));
    await a.sync.pull();
    const ids = (await a.db.objects.toArray()).map((o) => o.id);
    expect(ids).not.toContain(gone.id);
    expect(ids).toEqual(expect.arrayContaining([kept.id, unsynced.id]));
  });

  it('matches remote paths case-insensitively', async () => {
    const a = device(remote);
    const n = await a.repo.create('note', 'n');
    await a.sync.sync();
    vi.spyOn(remote, 'list').mockResolvedValueOnce({ changed: [], deleted: [`NOTES/${n.id.toLowerCase()}.MD`], cursor: 'x', reset: false });
    await a.sync.pull();
    expect(await a.db.objects.count()).toBe(0);
  });
});

describe('remote changes to identity', () => {
  it('a file moved remotely keeps the same object (found by id)', async () => {
    const a = device(remote);
    const n = await a.repo.create('note', 'n');
    await a.sync.sync();
    const content = remote.files.get(`notes/${n.id}.md`)!.content;
    await remote.remove(`notes/${n.id}.md`);
    remote.externalWrite(`archive/${n.id}.md`, content);
    await a.sync.sync();
    expect(await a.db.objects.count()).toBe(1);
    expect(await a.db.objects.get(n.id)).toMatchObject({ path: `archive/${n.id}.md`, dirty: 0 });
  });

  it('if the id in a file changes, the old local object is replaced', async () => {
    const a = device(remote);
    const n = await a.repo.create('note', 'n');
    await a.sync.sync();
    remote.externalWrite(`notes/${n.id}.md`, file('NEWID', 'note', 'n'));
    await a.sync.sync();
    expect((await a.db.objects.toArray()).map((o) => o.id)).toEqual(['NEWID']);
  });
});

describe('conflicts', () => {
  it('no conflict copy when both sides made the same change', async () => {
    const a = device(remote);
    const n = await a.repo.create('note', 'n');
    await a.sync.sync();
    const edited = await a.repo.update(n.id, { body: 'same\n' });
    remote.externalWrite(`notes/${n.id}.md`, serializeObject(edited!));
    await a.sync.sync();
    expect(await a.db.objects.count()).toBe(1);
    expect(await a.db.objects.get(n.id)).toMatchObject({ dirty: 0 });
  });

  it('conflicting daily notes keep the remote one as a note (not a second daily)', async () => {
    const a = device(remote);
    const d = await a.repo.daily('2026-11-27');
    await a.repo.update(d.id, { body: 'local' });
    remote.externalWrite('daily/2026-11-27.md', file(d.id, 'daily', 'Fri', 'remote\n', 'date: 2026-11-27\n'));
    await a.sync.sync();
    const all = await a.db.objects.toArray();
    expect(all).toHaveLength(2);
    const copy = all.find((o) => o.id !== d.id)!;
    expect(copy).toMatchObject({ type: 'note', body: 'remote\n', props: { conflictOf: d.id } });
    expect(copy.path).toBe(`notes/${copy.id}.md`);
    expect(parseObject(remote.files.get('daily/2026-11-27.md')!.content, '').body).toBe('local\n');
  });

  it('a new object whose path already exists remotely ends up as a conflict copy', async () => {
    const a = device(remote);
    const b = device(remote);
    const da = await a.repo.daily('2026-11-27');
    await a.repo.update(da.id, { body: 'from a' });
    await b.sync.sync(); // b's cursor is now *before* a's daily exists
    await a.sync.sync();
    const db_ = await b.repo.daily('2026-11-27');
    await b.repo.update(db_.id, { body: 'from b' });
    await b.sync.sync();
    const bodies = [...remote.files.values()].map((f) => parseObject(f.content, 'x/y.md').body.trim()).sort();
    expect(bodies).toEqual(['from a', 'from b']);
  });
});

describe('status and errors', () => {
  it('reports syncing → idle with lastSync and pending count', async () => {
    const a = device(remote);
    await a.repo.create('note', 'n');
    const states: SyncStatus[] = [];
    a.sync.subscribe((s) => states.push(s));
    await a.sync.sync();
    expect(states.map((s) => s.state)).toEqual(['idle', 'syncing', 'idle']);
    expect(states.at(-1)).toMatchObject({ pending: 0, error: null });
    expect(states.at(-1)!.lastSync).toMatch(/^2026-11-27T/);
  });

  it('auth failures surface as "unauthorized", other failures as "error"; both reject', async () => {
    const a = device(remote);
    vi.spyOn(remote, 'list').mockRejectedValueOnce(new AuthError('expired'));
    await expect(a.sync.sync()).rejects.toBeInstanceOf(AuthError);
    expect(a.sync.status).toMatchObject({ state: 'unauthorized', error: 'expired' });

    vi.spyOn(remote, 'list').mockRejectedValueOnce(new Error('offline'));
    await expect(a.sync.sync()).rejects.toThrow('offline');
    expect(a.sync.status).toMatchObject({ state: 'error', error: 'offline' });

    await a.sync.sync();
    expect(a.sync.status).toMatchObject({ state: 'idle', error: null });
  });

  it('a failed write aborts the run and the object stays dirty for the next run', async () => {
    const a = device(remote);
    const n = await a.repo.create('note', 'n');
    vi.spyOn(remote, 'write').mockRejectedValueOnce(new Error('500'));
    await expect(a.sync.sync()).rejects.toThrow('500');
    expect(await a.db.objects.get(n.id)).toMatchObject({ dirty: 1 });
    await a.sync.sync();
    expect(await a.db.objects.get(n.id)).toMatchObject({ dirty: 0 });
  });

  it('unsubscribe stops status updates', async () => {
    const a = device(remote);
    const fn = vi.fn();
    const off = a.sync.subscribe(fn);
    off();
    await a.sync.sync();
    expect(fn).toHaveBeenCalledTimes(1); // only the initial call on subscribe
  });

  it('overlapping sync() calls coalesce into one follow-up run', async () => {
    const a = device(remote);
    const list = vi.spyOn(remote, 'list');
    const p1 = a.sync.sync();
    const p2 = a.sync.sync();
    const p3 = a.sync.sync();
    expect(p2).toBe(p1);
    expect(p3).toBe(p1);
    await p1;
    expect(list).toHaveBeenCalledTimes(2);
  });

  it('a conflicting push triggers a second pull+push in the same run', async () => {
    const a = device(remote);
    const n = await a.repo.create('note', 'n');
    await a.sync.sync();
    await a.repo.update(n.id, { body: 'mine' });
    // Remote changes *after* our pull but before our push: hide it from the first pull.
    const engine = new SyncEngine(a.db, remote);
    const pull = vi.spyOn(engine, 'pull');
    pull.mockImplementationOnce(async () => {
      remote.externalWrite(`notes/${n.id}.md`, file(n.id, 'note', 'n', 'theirs\n'));
    });
    await engine.sync();
    expect(pull).toHaveBeenCalledTimes(2);
    const bodies = [...remote.files.values()].map((f) => parseObject(f.content, 'notes/x.md').body.trim()).sort();
    expect(bodies).toEqual(['mine', 'theirs']);
  });
});
