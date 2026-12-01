import { beforeEach, describe, expect, it } from 'vitest';
import type { YanotaDB } from '../db';
import { extractLinks } from '../links';
import { parseObject, serializeObject } from '../markdown';
import { Repo } from '../repo';
import { MemoryStorage } from '../storage/memory';
import { SyncEngine } from '../sync';
import { BUILTIN_TYPES, defaultTagColor, getType, normalizeTagName, objectPath, TAG_COLORS, tagColor } from '../types';
import { clock, freshDb } from './helpers';

let db: YanotaDB;
let repo: Repo;
beforeEach(() => {
  db = freshDb();
  repo = new Repo(db, clock());
});

describe('tag model', () => {
  it('every type except tag has a Tags field referencing tags', () => {
    for (const t of BUILTIN_TYPES) {
      const f = t.fields.find((f) => f.key === 'tags');
      if (t.name === 'tag') expect(f).toBeUndefined();
      else expect(f).toMatchObject({ kind: 'tags', refTypes: ['tag'] });
    }
  });

  it('the tag type has color and description, stored under tags/', () => {
    expect(getType('tag').fields.map((f) => f.key)).toEqual(['color', 'description']);
    expect(getType('tag').fields[0].options).toEqual(Object.keys(TAG_COLORS));
    expect(objectPath({ id: 'T1', type: 'tag', props: {} })).toBe('tags/T1.md');
  });

  it('normalizeTagName trims, drops leading #, collapses spaces', () => {
    expect(normalizeTagName('  ##  Deep   Work ')).toBe('Deep Work');
    expect(normalizeTagName('c#')).toBe('c#');
    expect(normalizeTagName('  # ')).toBe('');
  });

  it('defaultTagColor is stable, valid and never gray', () => {
    for (const n of ['work', 'Work', 'ideas', 'x', '']) {
      expect(defaultTagColor(n)).toBe(defaultTagColor(n.toLowerCase()));
      expect(Object.keys(TAG_COLORS)).toContain(defaultTagColor(n));
      expect(defaultTagColor(n)).not.toBe('gray');
    }
  });

  it('tagColor maps names to CSS colors with a gray fallback', () => {
    expect(tagColor('red')).toBe(TAG_COLORS.red);
    expect(tagColor('nope')).toBe(TAG_COLORS.gray);
    expect(tagColor(null)).toBe(TAG_COLORS.gray);
  });

  it('tags count as links (backlinks, graph) and round-trip through files', () => {
    const note = { id: 'N', type: 'note', title: 'n', created: 'c', updated: 'u', props: { tags: ['T1', 'T2'] }, body: '' };
    expect(extractLinks(note)).toEqual(['T1', 'T2']);
    const text = serializeObject(note);
    expect(text).toContain('tags:\n  - T1\n  - T2\n');
    expect(parseObject(text, 'notes/N.md').props.tags).toEqual(['T1', 'T2']);
  });
});

describe('Repo tags', () => {
  it('new tags get a default color unless one is given', async () => {
    expect((await repo.create('tag', 'work')).props.color).toBe(defaultTagColor('work'));
    expect((await repo.create('tag', 'x', { props: { color: 'gray' } })).props.color).toBe('gray');
    expect((await repo.create('note', 'n')).props.color).toBeUndefined();
  });

  it('findTag is case-insensitive, ignores #, skips deleted tags', async () => {
    const t = await repo.create('tag', 'Deep Work');
    expect((await repo.findTag('#deep work'))?.id).toBe(t.id);
    expect(await repo.findTag('deep')).toBeUndefined();
    expect(await repo.findTag('  ')).toBeUndefined();
    await db.objects.update(t.id, { remoteRev: 'r' });
    await repo.remove(t.id);
    expect(await repo.findTag('Deep Work')).toBeUndefined();
  });

  it('findTag only matches tags, not other objects with that title', async () => {
    await repo.create('note', 'work');
    expect(await repo.findTag('work')).toBeUndefined();
  });

  it('ensureTag reuses an existing tag, or creates a normalized one', async () => {
    const a = await repo.ensureTag('#Work ');
    expect(a).toMatchObject({ type: 'tag', title: 'Work' });
    expect((await repo.ensureTag('work')).id).toBe(a.id);
    expect(await db.objects.where('type').equals('tag').count()).toBe(1);
    await expect(repo.ensureTag(' # ')).rejects.toThrow('empty');
  });

  it('taggedWith returns objects carrying the tag (not ones that merely link to it)', async () => {
    const tag = await repo.ensureTag('work');
    const a = await repo.create('note', 'a', { props: { tags: [tag.id] } });
    const m = await repo.create('meeting', 'm', { props: { tags: ['other', tag.id] } });
    await repo.create('note', 'mentions', { body: `[work](yanota:${tag.id})` });
    expect((await repo.taggedWith(tag.id)).map((o) => o.id).sort()).toEqual([a.id, m.id].sort());
  });

  it('deleting a tag removes it from every tagged object (and keeps body links)', async () => {
    const tag = await repo.ensureTag('work');
    const keep = await repo.ensureTag('keep');
    const a = await repo.create('note', 'a', { props: { tags: [tag.id, keep.id] } });
    const b = await repo.create('task', 'b', { props: { tags: [tag.id] } });
    const c = await repo.create('note', 'c', { body: `[work](yanota:${tag.id})` });
    await repo.remove(tag.id);
    expect(await db.objects.get(tag.id)).toBeUndefined();
    expect((await repo.get(a.id))!.props.tags).toEqual([keep.id]);
    expect((await repo.get(b.id))!.props.tags).toEqual([]);
    expect((await repo.get(c.id))!.body).toContain(tag.id);
  });

  it('deleting a tag is atomic: if any step fails, nothing changes', async () => {
    const tag = await repo.ensureTag('work');
    const a = await repo.create('note', 'a', { props: { tags: [tag.id] } });
    const b = await repo.create('note', 'b', { props: { tags: [tag.id] } });
    const update = repo.update.bind(repo);
    let calls = 0;
    repo.update = async (...args) => {
      if (++calls === 2) throw new Error('disk full');
      return update(...args);
    };
    await expect(repo.remove(tag.id)).rejects.toThrow('disk full');
    repo.update = update;
    expect(await repo.get(tag.id)).toBeDefined();
    expect((await repo.get(a.id))!.props.tags).toEqual([tag.id]);
    expect((await repo.get(b.id))!.props.tags).toEqual([tag.id]);
  });

  it('a deleted tag disappears from the files in remote storage too', async () => {
    const remote = new MemoryStorage();
    const sync = new SyncEngine(db, remote, clock());
    const tag = await repo.ensureTag('work');
    const n = await repo.create('note', 'n', { props: { tags: [tag.id] } });
    await sync.sync();
    expect(remote.files.has(`tags/${tag.id}.md`)).toBe(true);
    expect(remote.files.get(`notes/${n.id}.md`)!.content).toContain(tag.id);

    await repo.remove(tag.id);
    await sync.sync();
    expect(remote.files.has(`tags/${tag.id}.md`)).toBe(false);
    expect(remote.files.get(`notes/${n.id}.md`)!.content).not.toContain(tag.id);
  });
});
