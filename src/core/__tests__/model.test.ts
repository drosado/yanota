/** types.ts, links.ts and db.ts helpers. */
import { describe, expect, it } from 'vitest';
import { calendarDates, fromStored, getMeta, setMeta, toStored } from '../db';
import { bodyLinks, extractLinks, fieldLinks, idFromHref, objectHref } from '../links';
import { BUILTIN_TYPES, dailyId, defaultProps, getType, objectPath, typeForFolder, type YObject } from '../types';
import { freshDb } from './helpers';

const base: YObject = { id: 'X', type: 'note', title: 't', created: 'c', updated: 'u', props: {}, body: '' };

describe('types', () => {
  it('has unique names and folders for built-in types', () => {
    expect(new Set(BUILTIN_TYPES.map((t) => t.name)).size).toBe(BUILTIN_TYPES.length);
    expect(new Set(BUILTIN_TYPES.map((t) => t.folder)).size).toBe(BUILTIN_TYPES.length);
  });

  it('every ref field points to existing types', () => {
    const names = new Set(BUILTIN_TYPES.map((t) => t.name));
    for (const t of BUILTIN_TYPES) for (const f of t.fields) for (const r of f.refTypes ?? []) expect(names).toContain(r);
  });

  it('getType falls back to a generic schema for unknown types', () => {
    expect(getType('person').plural).toBe('People');
    expect(getType('recipe')).toMatchObject({ name: 'recipe', label: 'recipe', folder: 'recipe', fields: [] });
  });

  it('typeForFolder maps folders back to types', () => {
    expect(typeForFolder('people')?.name).toBe('person');
    expect(typeForFolder('nope')).toBeUndefined();
  });

  it('defaultProps', () => {
    expect(defaultProps('task')).toEqual({ status: 'todo' });
    expect(defaultProps('project')).toEqual({ status: 'active' });
    expect(defaultProps('note')).toEqual({});
  });

  it('objectPath uses the id, except daily notes which use their date', () => {
    expect(objectPath({ id: 'A', type: 'person', props: {} })).toBe('people/A.md');
    expect(objectPath({ id: 'daily-x', type: 'daily', props: {} })).toBe('daily/daily-x.md');
    expect(objectPath({ id: 'A', type: 'recipe', props: {} })).toBe('recipe/A.md');
    expect(dailyId('2026-11-27')).toBe('daily-2026-11-27');
  });
});

describe('links', () => {
  it('objectHref / idFromHref round-trip and reject other URLs', () => {
    expect(idFromHref(objectHref('01ABC_d-e'))).toBe('01ABC_d-e');
    expect(idFromHref('  yanota:X  ')).toBe('X');
    for (const h of [null, undefined, '', 'https://x.y', 'yanota:', 'yanota:a b', 'yanota:a/b']) expect(idFromHref(h)).toBeNull();
  });

  it('bodyLinks handles titles, angle brackets and multiple links per line', () => {
    expect(bodyLinks('[a](yanota:A "t") [b](<yanota:B>) [c]( yanota:C ) [d](https://d) yanota:E')).toEqual(['A', 'B', 'C']);
  });

  it('fieldLinks only reads ref/refs fields with values', () => {
    const t = { type: 'task', props: { project: '', assignee: 'P', status: 'Q' } };
    expect(fieldLinks(t)).toEqual(['P']);
    expect(fieldLinks({ type: 'meeting', props: { attendees: ['A', ''], project: null } })).toEqual(['A']);
    expect(fieldLinks({ type: 'recipe', props: { x: 'Y' } })).toEqual([]);
  });

  it('extractLinks deduplicates fields + body', () => {
    expect(extractLinks({ id: 'T', type: 'task', props: { assignee: 'P' }, body: '[p](yanota:P)' })).toEqual(['P']);
  });
});

describe('db helpers', () => {
  it('calendarDates per type', () => {
    expect(calendarDates({ ...base, type: 'daily', props: { date: '2026-11-27' } })).toEqual(['2026-11-27']);
    expect(calendarDates({ ...base, type: 'meeting', props: { start: '2026-11-27T09:30' } })).toEqual(['2026-11-27']);
    expect(calendarDates({ ...base, type: 'task', props: { due: '2026-12-01' } })).toEqual(['2026-12-01']);
    expect(calendarDates({ ...base, type: 'project', props: { due: '2026-12-31', start: '2026-01-01' } })).toEqual(['2026-12-31']);
    expect(calendarDates({ ...base, type: 'task', props: { due: 'tomorrow' } })).toEqual([]);
    expect(calendarDates({ ...base, type: 'task', props: { due: ['2026-12-01'] } })).toEqual([]);
    expect(calendarDates({ ...base, type: 'note', props: { due: '2026-12-01' } })).toEqual([]);
  });

  it('toStored derives index fields; fromStored strips them', () => {
    const s = toStored({ ...base, body: '[a](yanota:A)' }, { remoteRev: null, dirty: 1 });
    expect(s).toMatchObject({ links: ['A'], calDates: [], path: 'notes/X.md', pathKey: 'notes/x.md', deleted: 0, version: 0 });
    expect(toStored(base, { remoteRev: 'r', dirty: 0, path: 'Notes/Foo.md' }).pathKey).toBe('notes/foo.md');
    expect(fromStored(s)).toEqual({ ...base, body: '[a](yanota:A)' });
  });

  it('meta get/set', async () => {
    const db = freshDb();
    expect(await getMeta(db, 'k')).toBeUndefined();
    await setMeta(db, 'k', { a: 1 });
    expect(await getMeta(db, 'k')).toEqual({ a: 1 });
  });
});
