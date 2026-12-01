/** Grouping of tasks by status, in board order, for the task list and board. */
import type { StoredObject } from '../core/db';
import { TASK_STATUSES, taskStatus } from '../core/types';

export interface TaskGroup {
  /** The stored status value; '' for the "Other" group. */
  value: string;
  label: string;
  color: string;
  tasks: StoredObject[];
}

/**
 * One group per known status (always present, possibly empty), in TASK_STATUSES order, plus an
 * "Other" group for statuses yanota does not know (e.g. written by another tool), only when non-empty.
 * Tasks keep their order within a group.
 */
export function groupTasks(tasks: StoredObject[]): TaskGroup[] {
  const groups: TaskGroup[] = TASK_STATUSES.map((s) => ({ value: s.value, label: s.label, color: s.color, tasks: [] }));
  const other: TaskGroup = { value: '', label: 'Other', color: 'var(--muted)', tasks: [] };
  for (const t of tasks) (groups.find((g) => g.value === taskStatus(t.props)) ?? other).tasks.push(t);
  return other.tasks.length ? [...groups, other] : groups;
}
