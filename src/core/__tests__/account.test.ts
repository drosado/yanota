import { describe, expect, it, vi } from 'vitest';
import { getMeta } from '../db';
import { parseObject } from '../markdown';
import { MemoryStorage } from '../storage/memory';
import { SyncEngine } from '../sync';
import { device } from './helpers';

/** A second account whose server cannot use another account's cursor: every listing is a full reset. */
function freshAccount(name: string) {
  const s = new MemoryStorage(name);
  const list = s.list.bind(s);
  s.list = () => list(undefined);
  return s;
}

describe('switching Dropbox accounts', () => {
  it('connecting a different account keeps every local note and uploads it there (regression: notes were deleted)', async () => {
    const accountA = new MemoryStorage('A');
    const a = device(accountA);
    const n = await a.repo.create('note', 'Important note', { body: 'keep me' });
    await a.sync.sync();

    const accountB = freshAccount('B');
    await new SyncEngine(a.db, accountB).sync();

    expect((await a.repo.get(n.id))?.body).toBe('keep me');
    expect(parseObject(accountB.files.get(`notes/${n.id}.md`)!.content, '').body).toBe('keep me\n');
    expect(await a.db.objects.where('dirty').equals(1).count()).toBe(0);
    expect(accountA.files.size).toBe(1); // the old account is left alone
  });

  it('drops deletions still pending for the old account instead of sending them to the new one', async () => {
    const accountA = new MemoryStorage('A');
    const a = device(accountA);
    const gone = await a.repo.create('note', 'gone');
    await a.sync.sync();
    await a.repo.remove(gone.id); // tombstone, not yet pushed

    const accountB = freshAccount('B');
    accountB.externalWrite(`notes/${gone.id}.md`, `---\nid: ${gone.id}\ntype: note\ntitle: B's own copy\n---\n`);
    const remove = vi.spyOn(accountB, 'remove');
    await new SyncEngine(a.db, accountB).sync();
    expect(remove).not.toHaveBeenCalled();
    expect(accountB.files.has(`notes/${gone.id}.md`)).toBe(true);
  });

  it('reconnecting the same account changes nothing (no re-upload)', async () => {
    const remote = new MemoryStorage('A');
    const a = device(remote);
    await a.repo.create('note', 'n');
    await a.sync.sync();
    const write = vi.spyOn(remote, 'write');
    await new SyncEngine(a.db, remote).sync();
    expect(write).not.toHaveBeenCalled();
  });

  it('records the account on first sync without resetting anything', async () => {
    const remote = new MemoryStorage('A');
    const a = device(remote);
    const n = await a.repo.create('note', 'n');
    await a.sync.sync();
    expect(await getMeta(a.db, 'sync.account.memory')).toBe('A');
    expect(await a.db.objects.get(n.id)).toMatchObject({ dirty: 0 });
    expect(await getMeta<string>(a.db, 'sync.cursor.memory')).toBeDefined();
  });

  it('after a switch the cursor of the old account is not reused', async () => {
    const accountA = new MemoryStorage('A');
    const a = device(accountA);
    await a.repo.create('note', 'n');
    await a.sync.sync();
    const accountB = new MemoryStorage('B');
    const list = vi.spyOn(accountB, 'list');
    await new SyncEngine(a.db, accountB).sync();
    expect(list.mock.calls[0][0]).toBeUndefined(); // full listing, not A's cursor
  });
});
