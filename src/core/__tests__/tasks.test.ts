import { describe, expect, it } from 'vitest';
import { toStored } from '../db';
import { choiceLabel, getType, TAG_COLORS, TASK_STATUSES, taskStatus, type YObject } from '../types';
import { groupTasks } from '../../ui/taskGroups';

describe('task statuses', () => {
  it('are, in order: to do (red), next up (yellow), in progress (blue), on hold (purple), done (green)', () => {
    expect(TASK_STATUSES.map((s) => [s.value, s.label, s.color])).toEqual([
      ['todo', 'To do', TAG_COLORS.red],
      ['next', 'Next up', TAG_COLORS.yellow],
      ['doing', 'In progress', TAG_COLORS.blue],
      ['hold', 'On hold', TAG_COLORS.purple],
      ['done', 'Done', TAG_COLORS.green],
    ]);
  });

  it('the task schema lists them as options with labels; stored values of earlier versions are kept', () => {
    const f = getType('task').fields.find((f) => f.key === 'status')!;
    expect(f.options).toEqual(['todo', 'next', 'doing', 'hold', 'done']);
    expect(choiceLabel(f, 'hold')).toBe('On hold');
    expect(choiceLabel(f, 'waiting')).toBe('waiting'); // unknown values show as themselves
    for (const old of ['todo', 'doing', 'done']) expect(f.options).toContain(old);
  });

  it('taskStatus defaults to todo', () => {
    expect(taskStatus({})).toBe('todo');
    expect(taskStatus({ status: '' })).toBe('todo');
    expect(taskStatus({ status: null })).toBe('todo');
    expect(taskStatus({ status: 'hold' })).toBe('hold');
  });
});

describe('groupTasks', () => {
  const task = (id: string, status?: string): YObject => ({
    id, type: 'task', title: id, created: '', updated: '', body: '', props: status === undefined ? {} : { status },
  });
  const rows = (...ts: YObject[]) => ts.map((t) => toStored(t, { remoteRev: null, dirty: 0 }));

  it('always has the five status groups in order, empty ones included, and keeps task order', () => {
    const g = groupTasks(rows(task('a', 'done'), task('b'), task('c', 'next'), task('d', 'todo')));
    expect(g.map((x) => x.value)).toEqual(['todo', 'next', 'doing', 'hold', 'done']);
    expect(g.map((x) => x.tasks.map((t) => t.id))).toEqual([['b', 'd'], ['c'], [], [], ['a']]);
  });

  it('adds an "Other" group only for statuses yanota does not know', () => {
    expect(groupTasks(rows(task('a'))).some((x) => x.label === 'Other')).toBe(false);
    const g = groupTasks(rows(task('a', 'waiting'), task('b', 'blocked')));
    expect(g.at(-1)).toMatchObject({ value: '', label: 'Other' });
    expect(g.at(-1)!.tasks.map((t) => t.id)).toEqual(['a', 'b']);
  });
});

describe('filterByTags', async () => {
  const { filterByTags } = await import('../../ui/TypeList');
  const t = (id: string, tags?: string[]) => toStored({ id, type: 'task', title: id, created: '', updated: '', body: '', props: tags ? { tags } : {} }, { remoteRev: null, dirty: 0 });
  const all = [t('a', ['W', 'U']), t('b', ['W']), t('c'), t('d', ['U'])];
  it('keeps tasks that have every selected tag', () => {
    expect(filterByTags(all, []).map((x) => x.id)).toEqual(['a', 'b', 'c', 'd']);
    expect(filterByTags(all, ['W']).map((x) => x.id)).toEqual(['a', 'b']);
    expect(filterByTags(all, ['W', 'U']).map((x) => x.id)).toEqual(['a']);
    expect(filterByTags(all, ['nope']).map((x) => x.id)).toEqual([]);
  });
});
