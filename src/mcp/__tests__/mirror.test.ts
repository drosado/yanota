import { describe, expect, it, vi } from 'vitest';
import { MemoryStorage } from '../../core/storage/memory';
import { Mirror, type MirrorState, type MirrorStore } from '../mirror';

function memoryStore(initial: MirrorState | null = null) {
  let state = initial;
  const store: MirrorStore & { saves: number } = {
    saves: 0,
    load: () => state && JSON.parse(JSON.stringify(state)),
    save(s) {
      state = JSON.parse(JSON.stringify(s));
      store.saves++;
    },
  };
  return store;
}

const sorted = (m: Mirror) => m.files().sort(([a], [b]) => a.localeCompare(b));

describe('Mirror', () => {
  it('downloads everything first, then only what changed', async () => {
    const remote = new MemoryStorage();
    await remote.write('notes/a.md', 'A', null);
    await remote.write('notes/b.md', 'B', null);
    const mirror = new Mirror(remote, memoryStore());
    const read = vi.spyOn(remote, 'read');

    expect(await mirror.refresh()).toBe(true);
    expect(sorted(mirror)).toEqual([['notes/a.md', 'A'], ['notes/b.md', 'B']]);
    expect(read).toHaveBeenCalledTimes(2);

    expect(await mirror.refresh()).toBe(false);
    expect(read).toHaveBeenCalledTimes(2);

    const { rev } = await remote.read('notes/a.md');
    await remote.write('notes/a.md', 'A2', rev);
    await remote.remove('notes/b.md');
    read.mockClear();
    expect(await mirror.refresh()).toBe(true);
    expect(sorted(mirror)).toEqual([['notes/a.md', 'A2']]);
    expect(read.mock.calls.map((c) => c[0])).toEqual(['notes/a.md']);
  });

  it('matches deletions reported in lower case', async () => {
    const remote = new MemoryStorage();
    await remote.write('Notes/A.md', 'A', null);
    const mirror = new Mirror(remote, memoryStore());
    await mirror.refresh();
    vi.spyOn(remote, 'list').mockResolvedValueOnce({ changed: [], deleted: ['notes/a.md'], cursor: 'c', reset: false });
    expect(await mirror.refresh()).toBe(true);
    expect(mirror.files()).toEqual([]);
  });

  it('a deleted folder removes every file under it, and only those', async () => {
    const remote = new MemoryStorage();
    await remote.write('notes/a.md', 'A', null);
    await remote.write('notes/sub/b.md', 'B', null);
    await remote.write('notes-old/c.md', 'C', null);
    const mirror = new Mirror(remote, memoryStore());
    await mirror.refresh();
    remote.removeFolder('Notes');
    expect(await mirror.refresh()).toBe(true);
    expect(mirror.files()).toEqual([['notes-old/c.md', 'C']]);
  });

  it('on a full listing drops files no longer listed and keeps unchanged ones without downloading', async () => {
    const remote = new MemoryStorage();
    await remote.write('notes/a.md', 'A', null);
    await remote.write('notes/b.md', 'B', null);
    const mirror = new Mirror(remote, memoryStore());
    await mirror.refresh();
    const read = vi.spyOn(remote, 'read');
    const a = remote.files.get('notes/a.md')!;
    vi.spyOn(remote, 'list').mockResolvedValueOnce({ changed: [{ path: 'notes/a.md', rev: a.rev }], deleted: [], cursor: 'x', reset: true });
    expect(await mirror.refresh()).toBe(true);
    expect(mirror.files()).toEqual([['notes/a.md', 'A']]);
    expect(read).not.toHaveBeenCalled();
  });

  it('continues from the saved state in a new run', async () => {
    const remote = new MemoryStorage();
    await remote.write('notes/a.md', 'A', null);
    const store = memoryStore();
    await new Mirror(remote, store).refresh();
    await remote.write('notes/b.md', 'B', null);

    const next = new Mirror(remote, store);
    expect(next.files()).toEqual([['notes/a.md', 'A']]);
    const read = vi.spyOn(remote, 'read');
    await next.refresh();
    expect(read.mock.calls.map((c) => c[0])).toEqual(['notes/b.md']);
    expect(sorted(next)).toEqual([['notes/a.md', 'A'], ['notes/b.md', 'B']]);
  });

  it('keeps the files downloaded before a failed download, and lists the failed one again', async () => {
    const remote = new MemoryStorage();
    await remote.write('notes/a.md', 'A', null);
    await remote.write('notes/b.md', 'B', null);
    const store = memoryStore();
    const mirror = new Mirror(remote, store);
    const read = vi.spyOn(remote, 'read');
    read.mockImplementationOnce(async () => {
      throw new Error('offline');
    });
    await expect(mirror.refresh()).rejects.toThrow('offline');
    expect(mirror.files()).toHaveLength(1);
    expect(store.saves).toBe(1);
    read.mockClear();
    expect(await mirror.refresh()).toBe(true);
    expect(sorted(mirror)).toEqual([['notes/a.md', 'A'], ['notes/b.md', 'B']]);
    expect(read).toHaveBeenCalledTimes(1);
  });

  it('saves only when files or the cursor changed, and ignores a corrupt saved state', async () => {
    const remote = new MemoryStorage();
    await remote.write('notes/a.md', 'A', null);
    const store = memoryStore({ files: null } as unknown as MirrorState);
    const mirror = new Mirror(remote, store);
    expect(mirror.files()).toEqual([]);
    await mirror.refresh();
    await mirror.refresh();
    expect(store.saves).toBe(1);
  });
});
