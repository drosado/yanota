import { describe, expect, it, vi } from 'vitest';
import { serializeObject } from '../../core/markdown';
import { MemoryStorage } from '../../core/storage/memory';
import { AuthError } from '../../core/storage/types';
import { Mirror } from '../mirror';
import { liveIndex, yanotaServer } from '../server';

const noStore = { load: () => null, save: () => {} };

async function storageWith() {
  const remote = new MemoryStorage();
  await remote.write(
    'notes/n1.md',
    serializeObject({ id: 'n1', type: 'note', title: 'Plan', created: '2026-12-01T00:00:00Z', updated: '2026-12-01T00:00:00Z', props: {}, body: 'Ship it' }),
    null,
  );
  await remote.write(
    'tasks/t1.md',
    serializeObject({ id: 't1', type: 'task', title: 'Write [plan]', created: '2026-12-01T00:00:00Z', updated: '2026-12-02T00:00:00Z', props: { due: '2026-12-11' }, body: 'See [Plan](yanota:n1)' }),
    null,
  );
  return remote;
}

async function call(server: ReturnType<typeof yanotaServer>, name: string, args: Record<string, unknown>) {
  const reply = JSON.parse((await server.handleLine(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } })))!);
  return reply.result as { content: { text: string }[]; isError?: boolean };
}

describe('liveIndex', () => {
  it('refreshes at most every maxAgeMs and rebuilds only after changes', async () => {
    const remote = await storageWith();
    const mirror = new Mirror(remote, noStore);
    const refresh = vi.spyOn(mirror, 'refresh');
    let t = 0;
    const index = liveIndex(mirror, { maxAgeMs: 1000, now: () => t });
    const first = await index();
    expect(first.objects).toHaveLength(2);
    t = 500;
    expect(await index()).toBe(first);
    expect(refresh).toHaveBeenCalledTimes(1);
    t = 1500;
    expect(await index()).toBe(first);
    expect(refresh).toHaveBeenCalledTimes(2);
    await remote.write('notes/n2.md', '# New', null);
    t = 3000;
    expect((await index()).objects).toHaveLength(3);
  });

  it('uses the last copy when storage cannot be reached, and fails only without one', async () => {
    const remote = await storageWith();
    const log = vi.fn();
    const index = liveIndex(new Mirror(remote, noStore), { maxAgeMs: 0, log });
    vi.spyOn(remote, 'list').mockRejectedValueOnce(new Error('offline'));
    await expect(index()).rejects.toThrow('offline');
    expect((await index()).objects).toHaveLength(2);
    vi.spyOn(remote, 'list').mockRejectedValueOnce(new Error('offline'));
    expect((await index()).objects).toHaveLength(2);
    expect(log).toHaveBeenCalledWith('Could not refresh from storage, using the last copy: offline');
  });

  it('after a failed refresh, waits maxAgeMs before trying again', async () => {
    const remote = await storageWith();
    const mirror = new Mirror(remote, noStore);
    let t = 0;
    const index = liveIndex(mirror, { maxAgeMs: 1000, now: () => t });
    await index();
    const list = vi.spyOn(remote, 'list').mockRejectedValue(new Error('offline'));
    t = 2000;
    expect((await index()).objects).toHaveLength(2);
    t = 2500;
    await index();
    expect(list).toHaveBeenCalledTimes(1);
  });

  it('starts from the cached files when storage cannot be reached', async () => {
    const remote = await storageWith();
    const cached = new Mirror(remote, noStore);
    await cached.refresh();
    const saved = { cursor: null, files: Object.fromEntries(cached.files().map(([p, c]) => [p, { rev: 'r', content: c }])) };
    vi.spyOn(remote, 'list').mockRejectedValue(new Error('offline'));
    const index = liveIndex(new Mirror(remote, { load: () => saved, save: () => {} }));
    expect((await index()).objects).toHaveLength(2);
  });

  it('reports refused access with the login hint, even with a cached copy', async () => {
    const remote = await storageWith();
    const index = liveIndex(new Mirror(remote, noStore), { maxAgeMs: 0, loginHint: 'Run login' });
    await index();
    vi.spyOn(remote, 'list').mockRejectedValueOnce(new AuthError('Token refresh failed: 400'));
    const err = await index().catch((e: unknown) => e);
    expect(err).toBeInstanceOf(AuthError);
    expect((err as Error).message).toBe('Token refresh failed: 400. Run login');
  });
});

describe('yanota tools', () => {
  const server = async () => {
    const mirror = new Mirror(await storageWith(), noStore);
    return yanotaServer(liveIndex(mirror), 'https://example.test/yanota', '1');
  };

  it('offers the five read-only tools', async () => {
    const reply = JSON.parse((await (await server()).handleLine('{"jsonrpc":"2.0","id":1,"method":"tools/list"}'))!);
    expect(reply.result.tools.map((t: { name: string }) => t.name)).toEqual(['search', 'list_objects', 'read_object', 'list_tasks', 'agenda']);
  });

  it('reads an object with its app link, body and backlinks', async () => {
    const { content, isError } = await call(await server(), 'read_object', { id: 'n1' });
    expect(isError).toBeUndefined();
    const text = content[0].text;
    expect(text).toContain('"url": "https://example.test/yanota/o/n1"');
    expect(text).toContain('--- body ---\nShip it\n');
    expect(text).toMatch(/--- linked from ---\n\[[\s\S]*"id": "t1"/);
  });

  it('searches, lists, and answers empty results in words', async () => {
    const s = await server();
    expect(JSON.parse((await call(s, 'search', { query: 'plan' })).content[0].text).map((o: { id: string }) => o.id)).toEqual(['t1', 'n1']);
    expect((await call(s, 'search', { query: 'zebra' })).content[0].text).toBe('No objects match "zebra".');
    expect(JSON.parse((await call(s, 'list_objects', { type: 'note' })).content[0].text)).toHaveLength(1);
    expect(JSON.parse((await call(s, 'list_tasks', { due_before: '2026-12-31', limit: 5 })).content[0].text)[0].id).toBe('t1');
    expect(JSON.parse((await call(s, 'agenda', { from: '2026-12-11', to: '2026-12-11' })).content[0].text)[0]).toMatchObject({ id: 't1', date: '2026-12-11' });
    expect((await call(s, 'agenda', { from: '2027-01-01', to: '2027-01-02' })).content[0].text).toBe('Nothing between 2027-01-01 and 2027-01-02.');
  });

  it('rejects bad arguments as failed calls', async () => {
    const s = await server();
    const fails = async (name: string, args: Record<string, unknown>) => {
      const r = await call(s, name, args);
      expect(r.isError).toBe(true);
      return r.content[0].text;
    };
    expect(await fails('read_object', {})).toBe('Missing argument: id');
    expect(await fails('read_object', { id: 'nope' })).toBe('No object with id nope');
    expect(await fails('search', { query: 3 })).toBe('Argument query must be a string');
    expect(await fails('list_tasks', { due_before: '12/11/2026' })).toBe('Argument due_before must be a date (YYYY-MM-DD)');
    expect(await fails('list_objects', { limit: 0 })).toBe('Argument limit must be a positive integer');
    expect(await fails('agenda', { from: '2026-12-11', to: '2026-12-10' })).toBe('to is before from');
  });
});
