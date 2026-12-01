import { describe, expect, it } from 'vitest';
import { extractLinks, idFromHref, objectHref } from '../links';
import { parseObject, serializeObject } from '../markdown';
import { objectPath, type YObject } from '../types';

const task: YObject = {
  id: '01JD8XQ3V8T2K9M4N6P0R5S7W1',
  type: 'task',
  title: 'Send budget: draft #2 to Anna',
  created: '2026-11-27T18:02:11.000Z',
  updated: '2026-11-27T18:05:40.000Z',
  props: { status: 'todo', due: '2026-12-01', assignee: 'PERSON1', priority: null },
  body: 'From [Weekly sync](yanota:MEET1) with [Anna](yanota:PERSON1).\n',
};

describe('markdown serialization', () => {
  it('round-trips an object', () => {
    const text = serializeObject(task);
    expect(text).toMatch(/^---\nid: 01JD8XQ3V8T2K9M4N6P0R5S7W1\ntype: task\n/);
    expect(text).not.toContain('priority'); // empty props are omitted
    const back = parseObject(text, objectPath(task));
    expect(back).toEqual({ ...task, props: { status: 'todo', due: '2026-12-01', assignee: 'PERSON1' } });
  });

  it('keeps dates as strings', () => {
    const back = parseObject('---\nid: x\ntype: task\ntitle: t\ndue: 2026-12-01\n---\n', 'tasks/x.md');
    expect(back.props.due).toBe('2026-12-01');
  });

  it('parses files created outside yanota (no front matter)', () => {
    const o = parseObject('# Groceries\n- milk\n', 'notes/groceries.md');
    expect(o).toMatchObject({ id: 'notes-groceries', type: 'note', title: 'Groceries', body: '# Groceries\n- milk\n' });
    const d = parseObject('went for a run', 'daily/2026-11-20.md');
    expect(d).toMatchObject({ id: 'daily-2026-11-20', type: 'daily', props: { date: '2026-11-20' } });
  });

  it('derives paths from type and id (daily notes by date)', () => {
    expect(objectPath(task)).toBe('tasks/01JD8XQ3V8T2K9M4N6P0R5S7W1.md');
    expect(objectPath({ id: 'daily-2026-11-27', type: 'daily', props: { date: '2026-11-27' } })).toBe('daily/2026-11-27.md');
  });
});

describe('links', () => {
  it('collects ref fields and body links, deduplicated', () => {
    expect(extractLinks(task).sort()).toEqual(['MEET1', 'PERSON1']);
  });

  it('collects refs arrays and ignores self links', () => {
    const m = {
      id: 'M',
      type: 'meeting',
      props: { attendees: ['A', 'B'], project: 'P' },
      body: 'see [me](yanota:M) and [x](https://example.com)',
    };
    expect(extractLinks(m).sort()).toEqual(['A', 'B', 'P']);
  });
});

describe('markdown edge cases', () => {
  const o = (over: Partial<YObject> = {}): YObject => ({ ...task, props: {}, body: '', ...over });

  it('omits empty values and never lets props override reserved keys', () => {
    const text = serializeObject(o({ props: { tags: [], email: '', id: 'EVIL', title: 'EVIL', due: null } }));
    expect(text).not.toMatch(/tags|email|due|EVIL/);
  });

  it('normalizes the body: strips leading blank lines, ends with one newline, empty stays empty', () => {
    expect(serializeObject(o({ body: '\n\nhello' }))).toMatch(/---\nhello\n$/);
    expect(serializeObject(o({ body: 'x\n' }))).toMatch(/---\nx\n$/);
    expect(serializeObject(o({ body: '' }))).toMatch(/\n---\n$/);
  });

  it('round-trips titles and values that need YAML quoting', () => {
    const tricky = o({ title: 'a: b # c "d" \'e\' - [f]', props: { location: 'yes', tags: ['x: y', '123'] }, body: '---\nnot front matter\n' });
    const back = parseObject(serializeObject(tricky), 'tasks/x.md');
    expect(back.title).toBe(tricky.title);
    expect(back.props).toEqual({ location: 'yes', tags: ['x: y', '123'] });
    expect(back.body).toBe('---\nnot front matter\n');
  });

  it('accepts CRLF line endings and front matter at end of file', () => {
    expect(parseObject('---\r\nid: A\r\ntitle: T\r\n---\r\nbody', 'notes/a.md')).toMatchObject({ id: 'A', title: 'T', body: 'body' });
    expect(parseObject('---\nid: A\ntitle: T\n---', 'notes/a.md')).toMatchObject({ id: 'A', body: '' });
  });

  it('stringifies non-string scalars and drops null list items', () => {
    const p = parseObject('---\nid: A\ncount: 3\nflag: true\nlist: [1, null, b]\nempty:\n---\n', 'notes/a.md');
    expect(p.props).toEqual({ count: '3', flag: 'true', list: ['1', 'b'], empty: null });
  });

  it('ignores front matter that is not a mapping', () => {
    const p = parseObject('---\n- a\n- b\n---\n# Heading\n', 'notes/thing.md');
    expect(p).toMatchObject({ id: 'notes-thing', title: 'Heading', props: {} });
  });

  it('falls back to file name for title, note for type, and now for timestamps', () => {
    const p = parseObject('plain text', 'random/My file.md');
    expect(p).toMatchObject({ type: 'note', title: 'My file' });
    expect(Number.isNaN(Date.parse(p.created))).toBe(false);
    expect(parseObject('x', 'top.md')).toMatchObject({ id: 'top', type: 'note', title: 'top' });
  });

  it('derives link-safe ids for files without an id (regression: spaces broke linking)', () => {
    const p = parseObject('x', 'random/My file (v2).md');
    expect(p.id).toBe('random-My-file-v2-');
    expect(idFromHref(objectHref(p.id))).toBe(p.id);
    expect(parseObject('x', 'a/b/c.md').id).toBe('a-b-c');
  });

  it('prefers the explicit type over the folder', () => {
    expect(parseObject('---\ntype: person\n---\n', 'notes/a.md').type).toBe('person');
  });
});

describe('untrusted front matter', () => {
  it('ignores __proto__ (it would replace the fields object\'s prototype)', () => {
    const o = parseObject('---\nid: A\n__proto__: [1, 2]\nstatus: ok\n---\n', 'notes/a.md');
    expect(Object.getPrototypeOf(o.props)).toBe(Object.prototype);
    expect(Object.keys(o.props)).toEqual(['status']);
    expect(({} as Record<string, unknown>)[0]).toBeUndefined();
  });

  it('keeps fields named constructor or prototype as ordinary data, through a round-trip', () => {
    const o = parseObject('---\nid: A\ntype: note\ntitle: t\nconstructor: Alice\nprototype: v2\n---\n', 'notes/a.md');
    expect(o.props).toEqual({ constructor: 'Alice', prototype: 'v2' });
    expect(Object.getPrototypeOf(o.props)).toBe(Object.prototype);
    expect(parseObject(serializeObject(o), 'notes/a.md').props).toEqual({ constructor: 'Alice', prototype: 'v2' });
  });
});
