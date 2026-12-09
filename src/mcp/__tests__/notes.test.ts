import { describe, expect, it } from 'vitest';
import { serializeObject } from '../../core/markdown';
import { objectPath, type PropValue, type YObject } from '../../core/types';
import { NoteIndex } from '../notes';

let n = 0;
function obj(type: string, title: string, props: Record<string, PropValue> = {}, body = '', id = `${type}-${++n}`, updated = `2026-12-0${(n % 9) + 1}T10:00:00.000Z`): YObject {
  return { id, type, title, created: updated, updated, props, body };
}

const file = (o: YObject): [string, string] => [objectPath(o), serializeObject(o)];

function fixture() {
  const work = obj('tag', 'Work', { color: 'blue' }, '', 'tag-work');
  const home = obj('tag', 'Home', {}, '', 'tag-home');
  const ada = obj('person', 'Ada Lovelace', { organization: 'Analytical' }, '', 'ada');
  const proj = obj('project', 'Engine', { status: 'active', due: '2026-12-11' }, '', 'engine');
  const note = obj('note', 'Budget review', { tags: ['tag-work'] }, 'Numbers for the [Engine](yanota:engine) budget, ask [Ada](yanota:ada).', 'n1', '2026-12-01T10:00:00.000Z');
  const note2 = obj('note', 'Garden', { tags: ['tag-home'] }, 'Plant the budget tomatoes.', 'n2', '2026-12-05T10:00:00.000Z');
  const t1 = obj('task', 'Send budget', { status: 'doing', due: '2026-12-12', project: 'engine', tags: ['tag-work'] }, '', 't1', '2026-12-03T10:00:00.000Z');
  const t2 = obj('task', 'Water plants', { due: '2026-12-11' }, '', 't2');
  const t3 = obj('task', 'Someday', { status: 'next' }, '', 't3');
  const t4 = obj('task', 'Finished', { status: 'done', due: '2026-12-10' }, '', 't4');
  const meeting = obj(
    'meeting',
    'Kickoff',
    { start: '2026-12-11T09:30', attendees: ['ada'], gcalEventId: 'abc', gcalHash: 'h' },
    'Agenda: [budget](yanota:n1)',
    'm1',
    '2026-12-04T10:00:00.000Z',
  );
  const daily = obj('daily', '2026-12-10', { date: '2026-12-10' }, 'Today', 'daily-2026-12-10');
  const all = [work, home, ada, proj, note, note2, t1, t2, t3, t4, meeting, daily];
  return new NoteIndex(all.map(file));
}

describe('NoteIndex', () => {
  it('skips yanota settings files and files it cannot parse', () => {
    const index = new NoteIndex([
      ['.yanota/preferences.md', '---\nupdated: 2026-12-01T00:00:00Z\nmode: dark\n---\n'],
      ['.yanota/calendar.md', '---\nrules: []\n---\n'],
      ['notes/bad.md', '---\n: [unclosed\n---\nbody'],
      ['notes/plain.md', '# Plain\n\nWritten by another tool'],
    ]);
    expect(index.objects.map((o) => o.title)).toEqual(['Plain']);
  });

  it('search needs every word, puts title matches first, and filters by type and tag', () => {
    const index = fixture();
    expect(index.search('budget').map((o) => o.id)).toEqual(['t1', 'n1', 'n2', 'm1']);
    expect(index.search('budget engine').map((o) => o.id)).toEqual(['t1', 'n1']);
    expect(index.search('budget', { type: 'note' }).map((o) => o.id)).toEqual(['n1', 'n2']);
    expect(index.search('budget', { tag: '#work' }).map((o) => o.id)).toEqual(['t1', 'n1']);
    expect(index.search('budget', { tag: 'nope' })).toEqual([]);
    expect(index.search('   ')).toEqual([]);
    expect(index.search('tomatoes')[0]).toMatchObject({ id: 'n2', snippet: 'Plant the budget tomatoes.', tags: ['Home'] });
  });

  it('search finds words in fields and cuts long snippets around the match', () => {
    const long = obj('note', 'Long', {}, `${'a '.repeat(100)}needle ${'b '.repeat(100)}`, 'long');
    const index = new NoteIndex([file(long), file(obj('person', 'Bob', { organization: 'Acme' }, '', 'bob'))]);
    expect(index.search('acme').map((o) => o.id)).toEqual(['bob']);
    const snippet = index.search('needle')[0].snippet!;
    expect(snippet).toMatch(/^….*needle.*…$/);
    expect(snippet.length).toBeLessThanOrEqual(162);
  });

  it('lists most recently updated first, with a limit, and shows references as titles', () => {
    const index = fixture();
    expect(index.list({ type: 'note' }).map((o) => o.id)).toEqual(['n2', 'n1']);
    expect(index.list({ limit: 3 })).toHaveLength(3);
    expect(index.list({ type: 'task', tag: 'work' })).toEqual([
      expect.objectContaining({ id: 't1', tags: ['Work'], fields: { status: 'doing', due: '2026-12-12', project: 'Engine' } }),
    ]);
  });

  it('lists tasks not done by due date, undated last; filters by status and due range', () => {
    const index = fixture();
    expect(index.tasks().map((o) => o.id)).toEqual(['t2', 't1', 't3']);
    expect(index.tasks()[0].fields).toEqual({ status: 'todo', due: '2026-12-11' });
    expect(index.tasks({ status: 'done' }).map((o) => o.id)).toEqual(['t4']);
    expect(index.tasks({ dueBefore: '2026-12-11' }).map((o) => o.id)).toEqual(['t2']);
    expect(index.tasks({ dueAfter: '2026-12-12' }).map((o) => o.id)).toEqual(['t1']);
  });

  it('agenda has meetings, due tasks and projects, and daily notes in the range, by date', () => {
    const index = fixture();
    expect(index.agenda('2026-12-10', '2026-12-11').map((o) => [o.date, o.id])).toEqual([
      ['2026-12-10', 'daily-2026-12-10'],
      ['2026-12-10', 't4'],
      ['2026-12-11', 'engine'],
      ['2026-12-11', 't2'],
      ['2026-12-11T09:30', 'm1'],
    ]);
    expect(index.agenda('2026-12-13', '2026-12-31')).toEqual([]);
  });

  it('reads an object with references resolved, hidden fields left out, and backlinks', () => {
    const index = fixture();
    const m = index.read('m1')!;
    expect(m.fields).toEqual({ start: '2026-12-11T09:30', attendees: ['Ada Lovelace (ada)'] });
    expect(m.body).toBe('Agenda: [budget](yanota:n1)\n');
    expect(index.read('n1')!.backlinks.map((o) => o.id)).toEqual(['m1']);
    expect(index.read('ada')!.backlinks.map((o) => o.id).sort()).toEqual(['m1', 'n1']);
    expect(index.read('t1')!.fields.project).toBe('Engine (engine)');
    expect(index.read('missing')).toBeUndefined();
  });

  it('search ignores hidden fields', () => {
    expect(fixture().search('abc')).toEqual([]);
  });

  it('keeps references to missing objects as ids', () => {
    const index = new NoteIndex([file(obj('task', 'Orphan', { project: 'gone' }, '', 'o1'))]);
    expect(index.read('o1')!.fields.project).toBe('gone');
    expect(index.list()[0].fields).toEqual({ status: 'todo', project: 'gone' });
  });
});
