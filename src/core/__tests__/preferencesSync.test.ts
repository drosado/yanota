import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_PREFERENCES, syncedPart } from '../preferences';
import { CALENDAR_RULES_PATH, parsePreferencesFile, PREFERENCES_PATH, serializePreferencesFile } from '../preferencesFile';
import { MemoryStorage } from '../storage/memory';
import { ConflictError } from '../storage/types';
import { SyncEngine, type SettingsChannel } from '../sync';
import { device } from './helpers';

describe('preferences file', () => {
  it('round-trips the synced preferences and the change time', () => {
    const prefs = { theme: 'dark', palette: 'nord', uiFont: 'inter', editorFont: 'source-serif' } as const;
    const text = serializePreferencesFile(prefs, '2026-12-02T10:00:00.000Z');
    expect(text).toMatch(/^---\nupdated: 2026-12-02T10:00:00.000Z\ntheme: dark\npalette: nord\n/);
    expect(text).toContain('Settings → Appearance');
    expect(parsePreferencesFile(text)).toEqual({ prefs, updated: '2026-12-02T10:00:00.000Z' });
  });

  it('keeps only the synced fields; invalid or missing ones fall back to defaults', () => {
    const r = parsePreferencesFile('---\ntheme: dark\npalette: rainbow\nfontSize: 20\nupdated: nonsense\n---\n');
    expect(r.prefs).toEqual({ ...syncedPart(DEFAULT_PREFERENCES), theme: 'dark' });
    expect(r.updated).toBeNull();
    expect(Object.keys(r.prefs)).not.toContain('fontSize');
  });

  it('gives the defaults for files it cannot read', () => {
    for (const bad of ['', 'no front matter', '---\n: : :\n---\n', '---\n- a list\n---\n']) {
      expect(parsePreferencesFile(bad)).toEqual({ prefs: syncedPart(DEFAULT_PREFERENCES), updated: null });
    }
  });
});

/** A channel that records what the engine does and uploads what a test puts in `pending`. */
function fakeChannel(path = PREFERENCES_PATH) {
  const calls: string[] = [];
  const ch = {
    path,
    rev: null as string | null,
    pending: null as string | null,
    received: vi.fn((content: string, rev: string) => {
      calls.push(`received ${content.trim()}`);
      ch.rev = rev;
    }),
    removed: vi.fn(() => {
      calls.push('removed');
      ch.rev = null;
    }),
    get unsent() {
      return ch.pending !== null;
    },
    outgoing: () => (ch.pending ? { content: ch.pending, baseRev: ch.rev } : null),
    uploaded: vi.fn((rev: string) => {
      calls.push('uploaded');
      ch.rev = rev;
      ch.pending = null;
    }),
    reset: vi.fn(() => {
      calls.push('reset');
      ch.rev = null;
    }),
    calls,
  };
  return ch satisfies SettingsChannel & { calls: string[] };
}

describe('SyncEngine settings channel', () => {
  let remote: MemoryStorage;
  beforeEach(() => {
    remote = new MemoryStorage();
  });

  it('delivers the remote file to the channel, never as an object, and only when it changed', async () => {
    remote.externalWrite(PREFERENCES_PATH, 'v1');
    const ch = fakeChannel();
    const a = device(remote);
    const engine = new SyncEngine(a.db, remote, undefined, ch);
    await engine.sync();
    expect(ch.calls).toEqual(['received v1']);
    expect(await a.db.objects.count()).toBe(0);
    await engine.sync();
    expect(ch.received).toHaveBeenCalledTimes(1);
    remote.externalWrite(PREFERENCES_PATH, 'v2');
    await engine.sync();
    expect(ch.calls).toEqual(['received v1', 'received v2']);
  });

  it('the preferences file is never an object, even without a channel; other files beside it still are', async () => {
    remote.externalWrite(PREFERENCES_PATH, '---\ntheme: dark\n---\n');
    const a = device(remote);
    await new SyncEngine(a.db, remote).sync();
    expect(await a.db.objects.count()).toBe(0);
    remote.externalWrite('.yanota/ideas.md', '# kept by hand');
    await new SyncEngine(a.db, remote).sync();
    expect((await a.db.objects.toArray()).map((o) => o.path)).toEqual(['.yanota/ideas.md']);
  });

  it('an unsent preferences change counts as pending in the sync status', async () => {
    remote.externalWrite(PREFERENCES_PATH, 'v1');
    const ch = fakeChannel();
    const a = device(remote);
    const engine = new SyncEngine(a.db, remote, undefined, ch);
    await engine.sync();
    expect(engine.status.pending).toBe(0);
    ch.pending = 'mine';
    vi.spyOn(remote, 'write').mockRejectedValue(new ConflictError(PREFERENCES_PATH));
    await engine.sync();
    expect(engine.status).toMatchObject({ state: 'idle', pending: 1 });
  });

  it('uploads what the channel has, creating then updating with the revision it last saw', async () => {
    const ch = fakeChannel();
    const a = device(remote);
    const engine = new SyncEngine(a.db, remote, undefined, ch);
    ch.pending = 'mine';
    const write = vi.spyOn(remote, 'write');
    await engine.sync();
    expect(write).toHaveBeenLastCalledWith(PREFERENCES_PATH, 'mine', null);
    expect(remote.files.get(PREFERENCES_PATH)!.content).toBe('mine');
    const rev = ch.rev;
    ch.pending = 'mine 2';
    await engine.sync();
    expect(write).toHaveBeenLastCalledWith(PREFERENCES_PATH, 'mine 2', rev);
    expect(ch.received).not.toHaveBeenCalled(); // its own uploads do not come back
  });

  it("a conflicting upload pulls the other device's version first, then retries", async () => {
    const ch = fakeChannel();
    const a = device(remote);
    const engine = new SyncEngine(a.db, remote, undefined, ch);
    await engine.sync();
    remote.externalWrite(PREFERENCES_PATH, 'theirs'); // appears after our pull...
    const pull = engine.pull.bind(engine);
    let first = true;
    vi.spyOn(engine, 'pull').mockImplementation(async () => {
      if (first) {
        first = false; // ...so the first pull of this run does not see it
        return;
      }
      return pull();
    });
    ch.pending = 'mine';
    await engine.sync();
    expect(ch.calls).toEqual(['received theirs', 'uploaded']);
    expect(remote.files.get(PREFERENCES_PATH)!.content).toBe('mine');
  });

  it('a create that conflicts with a file the incremental listing does not show reads that file, then retries', async () => {
    remote.externalWrite(PREFERENCES_PATH, 'theirs');
    const a = device(remote);
    await new SyncEngine(a.db, remote).sync(); // the cursor now lies past the file
    const ch = fakeChannel();
    ch.pending = 'mine';
    await new SyncEngine(a.db, remote, undefined, ch).sync();
    expect(ch.calls).toEqual(['received theirs', 'uploaded']);
    expect(remote.files.get(PREFERENCES_PATH)!.content).toBe('mine');
  });

  it('tells the channel when the file is deleted, incrementally or in a full listing', async () => {
    remote.externalWrite(PREFERENCES_PATH, 'v1');
    const ch = fakeChannel();
    const a = device(remote);
    const engine = new SyncEngine(a.db, remote, undefined, ch);
    await engine.sync();
    await remote.remove(PREFERENCES_PATH);
    await engine.sync();
    expect(ch.calls).toEqual(['received v1', 'removed']);

    remote.externalWrite(PREFERENCES_PATH, 'v2');
    await engine.sync();
    remote.files.delete(PREFERENCES_PATH); // gone without a change record: only a full listing shows it
    vi.spyOn(remote, 'list').mockImplementationOnce(() => MemoryStorage.prototype.list.call(remote, undefined));
    await engine.pull();
    expect(ch.calls.at(-1)).toBe('removed');
  });

  it('tells the channel when the folder holding its file is deleted', async () => {
    remote.externalWrite(PREFERENCES_PATH, 'v1');
    const ch = fakeChannel();
    const engine = new SyncEngine(device(remote).db, remote, undefined, ch);
    await engine.sync();
    remote.removeFolder('.yanota');
    await engine.pull();
    expect(ch.calls).toEqual(['received v1', 'removed']);
  });

  it('resets the channel when another account connects', async () => {
    const accountA = new MemoryStorage('A');
    accountA.externalWrite(PREFERENCES_PATH, 'from A');
    const a = device(accountA);
    const ch = fakeChannel();
    await new SyncEngine(a.db, accountA, undefined, ch).sync();
    const accountB = new MemoryStorage('B');
    await new SyncEngine(a.db, accountB, undefined, ch).sync();
    expect(ch.calls).toEqual(['received from A', 'reset']);
  });

  it('several channels each get their own file, and each one\'s unsent change counts as pending', async () => {
    remote.externalWrite(PREFERENCES_PATH, 'prefs v1');
    remote.externalWrite(CALENDAR_RULES_PATH, 'rules v1');
    const prefs = fakeChannel();
    const rules = fakeChannel(CALENDAR_RULES_PATH);
    const a = device(remote);
    const engine = new SyncEngine(a.db, remote, undefined, [prefs, rules]);
    await engine.sync();
    expect(prefs.calls).toEqual(['received prefs v1']);
    expect(rules.calls).toEqual(['received rules v1']);
    prefs.pending = 'p';
    rules.pending = 'r';
    vi.spyOn(remote, 'write').mockRejectedValue(new ConflictError('x'));
    vi.spyOn(remote, 'read').mockResolvedValue({ content: 'same', rev: 'same' });
    await engine.sync();
    expect(engine.status.pending).toBe(2);
  });
});
