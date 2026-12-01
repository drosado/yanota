import { describe, expect, it } from 'vitest';
import { formatDateTime } from '../common';
import { buildGraph } from '../graphData';

// a → b → c → d,  e (orphan),  p (person) → a,  x → missing
const objs = [
  { id: 'a', title: 'A', type: 'note', links: ['b'] },
  { id: 'b', title: 'B', type: 'task', links: ['c'] },
  { id: 'c', title: '', type: 'note', links: ['d'] },
  { id: 'd', title: 'D', type: 'note', links: [] },
  { id: 'e', title: 'E', type: 'note', links: [] },
  { id: 'p', title: 'P', type: 'person', links: ['a'] },
  { id: 'x', title: 'X', type: 'note', links: ['missing'] },
];
const ids = (g: ReturnType<typeof buildGraph>) => g.nodes.map((n) => n.id).sort();

describe('buildGraph', () => {
  it('shows linked objects only by default; drops links to missing objects', () => {
    const g = buildGraph(objs);
    expect(ids(g)).toEqual(['a', 'b', 'c', 'd', 'p']);
    expect(g.links).toHaveLength(4);
  });

  it('can include unlinked objects', () => {
    expect(ids(buildGraph(objs, { showOrphans: true }))).toEqual(['a', 'b', 'c', 'd', 'e', 'p', 'x']);
  });

  it('computes degree and titles', () => {
    const g = buildGraph(objs);
    expect(g.nodes.find((n) => n.id === 'a')).toMatchObject({ degree: 2 });
    expect(g.nodes.find((n) => n.id === 'c')).toMatchObject({ title: 'Untitled', degree: 2 });
  });

  it('focus: neighbourhood in both directions up to depth', () => {
    expect(ids(buildGraph(objs, { focus: 'b', depth: 1 }))).toEqual(['a', 'b', 'c']);
    expect(ids(buildGraph(objs, { focus: 'b', depth: 2 }))).toEqual(['a', 'b', 'c', 'd', 'p']);
    expect(ids(buildGraph(objs, { focus: 'e' }))).toEqual(['e']);
  });

  it('hidden types are removed (and cut paths), except the focused object', () => {
    expect(ids(buildGraph(objs, { hidden: new Set(['task']) }))).toEqual(['a', 'c', 'd', 'p']);
    expect(ids(buildGraph(objs, { focus: 'b', depth: 1, hidden: new Set(['task']) }))).toEqual(['a', 'b', 'c']);
    expect(ids(buildGraph(objs, { focus: 'a', depth: 3, hidden: new Set(['task']) }))).toEqual(['a', 'p']);
  });

  it('an unknown focus falls back to the full graph', () => {
    expect(ids(buildGraph(objs, { focus: 'nope' }))).toEqual(['a', 'b', 'c', 'd', 'p']);
  });
});

describe('formatDateTime', () => {
  it('formats dates and datetimes; passes through invalid; empty → ""', () => {
    expect(formatDateTime('2026-12-01')).toMatch(/2026/);
    expect(formatDateTime('2026-12-01')).not.toMatch(/:/);
    expect(formatDateTime('2026-12-01T14:30')).toMatch(/\d{1,2}:30/);
    expect(formatDateTime('soon')).toBe('soon');
    expect(formatDateTime(null)).toBe('');
    expect(formatDateTime(undefined)).toBe('');
  });
});
