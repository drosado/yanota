import { beforeEach, describe, expect, it } from 'vitest';
import { createDb, type YanotaDB } from '../db';
import { parseObject } from '../markdown';
import { Repo } from '../repo';
import { MemoryStorage } from '../storage/memory';
import { SyncEngine } from '../sync';

let n = 0;
function device(remote: MemoryStorage) {
  const db: YanotaDB = createDb(`test-${++n}`);
  return { db, repo: new Repo(db), sync: new SyncEngine(db, remote) };
}

let remote: MemoryStorage;
beforeEach(() => {
  remote = new MemoryStorage();
});

describe('SyncEngine', () => {
  it('pushes new objects and pulls them on another device', async () => {
    const a = device(remote);
    const b = device(remote);
    const t = await a.repo.create('task', 'Call Anna');
    await a.sync.sync();
    expect(remote.files.has(`tasks/${t.id}.md`)).toBe(true);
    expect(await a.db.objects.where('dirty').equals(1).count()).toBe(0);

    await b.sync.sync();
    expect((await b.repo.get(t.id))?.title).toBe('Call Anna');
  });

  it('propagates edits and deletions incrementally', async () => {
    const a = device(remote);
    const b = device(remote);
    const t = await a.repo.create('note', 'Draft');
    await a.sync.sync();
    await b.sync.sync();

    await b.repo.update(t.id, { body: 'edited on b' });
    await b.sync.sync();
    await a.sync.sync();
    expect((await a.repo.get(t.id))?.body).toBe('edited on b\n');

    await a.repo.remove(t.id);
    await a.sync.sync();
    expect(remote.files.size).toBe(0);
    await b.sync.sync();
    expect(await b.repo.get(t.id)).toBeUndefined();
  });

  it('keeps both versions on a conflicting edit', async () => {
    const a = device(remote);
    const b = device(remote);
    const t = await a.repo.create('note', 'Plan');
    await a.sync.sync();
    await b.sync.sync();

    await a.repo.update(t.id, { body: 'version A' });
    await b.repo.update(t.id, { body: 'version B' });
    await a.sync.sync();
    await b.sync.sync(); // b's push conflicts → pull → conflict copy → push

    const bodies = [...remote.files.values()].map((f) => parseObject(f.content, 'notes/x.md'));
    expect(bodies.map((o) => o.body.trim()).sort()).toEqual(['version A', 'version B']);
    const copy = bodies.find((o) => o.title.includes('conflicted copy'))!;
    expect(copy.body.trim()).toBe('version A');
    expect(copy.props.conflictOf).toBe(t.id);
    // The original keeps b's (local) edit.
    expect(parseObject(remote.files.get(`notes/${t.id}.md`)!.content, '').body.trim()).toBe('version B');

    await a.sync.sync();
    expect(await a.db.objects.count()).toBe(2);
  });

  it('a conflicted copy of a meeting does not take over its Google Calendar event', async () => {
    const a = device(remote);
    const b = device(remote);
    const m = await a.repo.create('meeting', 'Sync', { props: { gcalEventId: 'ev1', gcalAccount: 'me@x', gcalCalendar: 'c', gcalHash: 'h' } });
    await a.sync.sync();
    await b.sync.sync();
    await a.repo.update(m.id, { body: 'A' });
    await b.repo.update(m.id, { body: 'B' });
    await a.sync.sync();
    await b.sync.sync();
    const copy = (await b.db.objects.toArray()).find((o) => o.props.conflictOf === m.id)!;
    expect(copy.props).not.toHaveProperty('gcalEventId');
    expect(copy.props).not.toHaveProperty('gcalAccount');
    expect((await b.repo.get(m.id))!.props.gcalEventId).toBe('ev1');
  });

  it('merges the same daily note created on two devices', async () => {
    const a = device(remote);
    const b = device(remote);
    const da = await a.repo.daily('2026-11-27');
    await a.repo.update(da.id, { body: 'morning thoughts' });
    await a.sync.sync();

    await b.repo.daily('2026-11-27'); // empty, auto-created
    await b.sync.sync();
    expect((await b.repo.get(da.id))?.body.trim()).toBe('morning thoughts');
    expect(await b.db.objects.count()).toBe(1);
  });

  it('keeps an edit made while an upload was in flight', async () => {
    const a = device(remote);
    const t = await a.repo.create('note', 'x');
    const origWrite = remote.write.bind(remote);
    remote.write = async (...args) => {
      await a.repo.update(t.id, { body: 'typed during upload' });
      remote.write = origWrite;
      return origWrite(...args);
    };
    await a.sync.sync();
    expect((await a.db.objects.get(t.id))?.dirty).toBe(1);
    await a.sync.sync();
    expect(remote.files.get(`notes/${t.id}.md`)!.content).toContain('typed during upload');
  });

  it('imports files written by other tools', async () => {
    remote.externalWrite('people/anna.md', '# Anna Smith\nWorks in finance.\n');
    const a = device(remote);
    await a.sync.sync();
    const p = await a.repo.get('people-anna');
    expect(p).toMatchObject({ type: 'person', title: 'Anna Smith' });
  });
});
