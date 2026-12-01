import { strFromU8, unzipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { toStored } from '../db';
import { exportFileName, exportFiles, exportZip } from '../export';
import { parseObject } from '../markdown';
import type { YObject } from '../types';

const obj = (id: string, type: string, title: string, body = '', props: YObject['props'] = {}): YObject => ({
  id, type, title, created: '2026-12-01T10:00:00.000Z', updated: '2026-12-01T10:00:00.000Z', props, body,
});
const row = (o: YObject, extra: { path?: string; deleted?: 0 | 1 } = {}) => toStored(o, { remoteRev: null, dirty: 1, ...extra });

describe('exportFiles', () => {
  it('writes every object as Markdown at its storage path', () => {
    const files = exportFiles([
      row(obj('N1', 'note', 'Plan', 'body text\n')),
      row(obj('daily-2026-12-01', 'daily', 'Tuesday', 'today\n', { date: '2026-12-01' })),
      row(obj('T1', 'task', 'Call', '', { status: 'todo', tags: ['G1'] })),
    ]);
    expect(Object.keys(files)).toEqual(['daily/2026-12-01.md', 'notes/N1.md', 'tasks/T1.md']);
    expect(parseObject(files['notes/N1.md'], 'notes/N1.md')).toMatchObject({ id: 'N1', title: 'Plan', body: 'body text\n' });
    expect(parseObject(files['tasks/T1.md'], 'tasks/T1.md').props).toEqual({ status: 'todo', tags: ['G1'] });
  });

  it('leaves out deleted objects (pending remote deletion)', () => {
    expect(exportFiles([row(obj('N1', 'note', 'gone'), { deleted: 1 }), row(obj('N2', 'note', 'kept'))])).toHaveProperty(['notes/N2.md']);
    expect(Object.keys(exportFiles([row(obj('N1', 'note', 'gone'), { deleted: 1 })]))).toEqual([]);
  });

  it('keeps the path an object was synced at (files imported from other tools)', () => {
    expect(Object.keys(exportFiles([row(obj('people-anna', 'person', 'Anna'), { path: 'people/Anna Smith.md' })]))).toEqual(['people/Anna Smith.md']);
  });

  it('paths differing only by case get the id added, so unzipping on Windows overwrites nothing', () => {
    const files = exportFiles([
      row(obj('A', 'note', 'a'), { path: 'notes/Idea.md' }),
      row(obj('B', 'note', 'b'), { path: 'notes/idea.md' }),
    ]);
    expect(Object.keys(files)).toEqual(['notes/Idea.md', 'notes/idea-B.md']);
  });

  it('a suffixed path that is itself taken gets a counter, so no file is overwritten', () => {
    const files = exportFiles([
      row(obj('A', 'note', 'a'), { path: 'notes/Idea.md' }),
      row(obj('C', 'note', 'c'), { path: 'notes/idea-B.md' }),
      row(obj('B', 'note', 'b'), { path: 'notes/idea.md' }),
    ]);
    expect(Object.keys(files).sort()).toEqual(['notes/Idea.md', 'notes/idea-B-2.md', 'notes/idea-B.md']);
    expect(parseObject(files['notes/idea-B-2.md'], 'notes/idea-B-2.md').id).toBe('B');
  });
});

describe('exportZip', () => {
  it('round-trips through unzip with the given modification time', () => {
    const files = { 'notes/N1.md': '---\nid: N1\n---\nhéllo ✓\n', 'daily/2026-12-01.md': 'x' };
    const date = new Date(2026, 11, 1, 9, 30);
    const zip = exportZip(files, date);
    const out = unzipSync(zip);
    expect(Object.fromEntries(Object.entries(out).map(([k, v]) => [k, strFromU8(v)]))).toEqual(files);
    // Zip timestamps have 2-second resolution in local time.
    const view = new DataView(zip.buffer, zip.byteOffset);
    const dosTime = view.getUint16(10, true);
    expect([dosTime >> 11, (dosTime >> 5) & 63]).toEqual([9, 30]);
  });

  it('an empty export is a valid empty zip', () => {
    expect(unzipSync(exportZip({}))).toEqual({});
  });
});

it('exportFileName uses the local date', () => {
  expect(exportFileName(new Date(2026, 0, 5, 23, 59))).toBe('yanota-export-2026-01-05.zip');
});
