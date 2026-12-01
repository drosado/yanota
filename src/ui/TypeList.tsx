import { useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { repo } from '../app';
import type { StoredObject } from '../core/db';
import { todayISO } from '../core/repo';
import { getType, tagColor, TASK_STATUSES, taskStatus } from '../core/types';
import { formatDateTime, ObjectChip, StatusBadge, TagList, useObjects, useObjectsById } from './common';
import { groupTasks, type TaskGroup } from './taskGroups';

export function TypeList() {
  const { type = 'note' } = useParams();
  const t = getType(type);
  const rows = useObjects([type]);
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const taskView = params.get('view') === 'board' ? 'board' : 'list';
  const tagFilter = (params.get('tags') ?? '').split(',').filter(Boolean);
  const setTaskParams = (view: 'list' | 'board', tags: string[], replace: boolean) => {
    const next: Record<string, string> = {};
    if (view === 'board') next.view = view;
    if (tags.length) next.tags = tags.join(',');
    setParams(next, { replace });
  };

  const sorted = [...(rows ?? [])].sort((a, b) => {
    if (type === 'daily') return String(b.props.date).localeCompare(String(a.props.date));
    if (type === 'meeting') return String(b.props.start ?? '').localeCompare(String(a.props.start ?? ''));
    if (type === 'task') return (a.props.due ? String(a.props.due) : '9999').localeCompare(b.props.due ? String(b.props.due) : '9999');
    return b.updated.localeCompare(a.updated);
  });

  return (
    <div className={`page ${type === 'task' && taskView === 'board' ? 'wide' : ''}`} style={{ '--type-color': t.color } as React.CSSProperties}>
      <div className="page-head">
        <h1>
          {t.icon} {t.plural}
        </h1>
        <span className="spacer" />
        {type !== 'daily' && (
          <button className="primary" onClick={async () => navigate(`/o/${(await repo.create(type, '')).id}`)}>
            ＋ New {t.label.toLowerCase()}
          </button>
        )}
      </div>
      {type === 'task' ? (
        <TaskViews
          tasks={sorted}
          view={taskView}
          setView={(v) => setTaskParams(v, tagFilter, false)}
          tags={tagFilter}
          // Filter changes replace the history entry: Back leaves the page instead of undoing them.
          setTags={(tags) => setTaskParams(taskView, tags, true)}
        />
      ) : (
        <ul className="obj-list big">
          {sorted.map((o) => (
            <li key={o.id}>
              <ObjectChip obj={o} />
              <TagList ids={o.props.tags} />
              <span className="muted">{summary(o)}</span>
            </li>
          ))}
          {rows?.length === 0 && <li className="muted">Nothing here yet.</li>}
        </ul>
      )}
    </div>
  );
}

function summary(o: StoredObject): string {
  switch (o.type) {
    case 'meeting':
      return formatDateTime(o.props.start as string);
    case 'person':
      return [o.props.role, o.props.organization].filter(Boolean).join(' · ');
    case 'project':
      return [o.props.status, o.props.due && `due ${formatDateTime(o.props.due as string)}`].filter(Boolean).join(' · ');
    default:
      return new Date(o.updated).toLocaleDateString();
  }
}

function TaskViews({
  tasks,
  view,
  setView,
  tags,
  setTags,
}: {
  tasks: StoredObject[];
  view: 'list' | 'board';
  setView: (v: 'list' | 'board') => void;
  tags: string[];
  setTags: (tags: string[]) => void;
}) {
  const shown = filterByTags(tasks, tags);
  const refs = useObjectsById([...new Set(shown.flatMap((t) => [t.props.project, t.props.assignee].filter((x): x is string => typeof x === 'string')))]);
  const groups = groupTasks(shown);
  return (
    <>
      <TagFilter tasks={tasks} selected={tags} onChange={setTags} shown={shown.length} />
      <div className="tabs" role="tablist" aria-label="Task views">
        {(['list', 'board'] as const).map((v) => (
          <button key={v} role="tab" aria-selected={view === v} className={view === v ? 'active' : ''} onClick={() => setView(v)}>
            {v === 'list' ? '☰ List' : '▦ Board'}
          </button>
        ))}
      </div>
      {view === 'list' ? <TaskList groups={groups} refs={refs} /> : <KanbanBoard groups={groups} refs={refs} />}
    </>
  );
}

function setStatus(id: string, status: string) {
  return repo.update(id, { props: { status } });
}

function DueDate({ task }: { task: StoredObject }) {
  const due = task.props.due as string | undefined;
  if (!due) return null;
  const overdue = taskStatus(task.props) !== 'done' && due < todayISO();
  return <span className={`due ${overdue ? 'overdue' : ''}`}>📅 {formatDateTime(due)}</span>;
}

function RefChips({ task, refs }: { task: StoredObject; refs: Map<string, StoredObject> }) {
  return (
    <>
      {[task.props.project, task.props.assignee].map((id) => {
        const o = typeof id === 'string' ? refs.get(id) : undefined;
        return o ? <ObjectChip key={o.id} obj={o} /> : null;
      })}
    </>
  );
}

function TaskList({ groups, refs }: { groups: TaskGroup[]; refs: Map<string, StoredObject> }) {
  return (
    <div className="task-board">
      {groups.map((g) => (
        <section key={g.value || 'other'} className="section">
          <h3>
            <StatusBadge label={g.label} color={g.color} /> <span className="muted">({g.tasks.length})</span>
          </h3>
          <ul className="obj-list">
            {g.tasks.map((t) => (
              <li key={t.id} className={g.value === 'done' ? 'done' : ''}>
                <input
                  type="checkbox"
                  aria-label={`Done: ${t.title || 'Untitled'}`}
                  checked={g.value === 'done'}
                  onChange={(e) => setStatus(t.id, e.target.checked ? 'done' : 'todo')}
                />
                <ObjectChip obj={t} />
                <TagList ids={t.props.tags} />
                <DueDate task={t} />
                <RefChips task={t} refs={refs} />
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

/** One column per status; drag a card to another column, or use its status menu, to change the status. */
function KanbanBoard({ groups, refs }: { groups: TaskGroup[]; refs: Map<string, StoredObject> }) {
  const [over, setOver] = useState<string | null>(null);
  return (
    <div className="kanban">
      {groups.map((g) => {
        const droppable = g.value !== '';
        return (
          <section
            key={g.value || 'other'}
            className={`kanban-col ${over === g.value ? 'drop-target' : ''}`}
            style={{ '--status-color': g.color } as React.CSSProperties}
            aria-label={g.label}
            data-status={g.value}
            onDragOver={(e) => {
              if (!droppable || !e.dataTransfer.types.includes('application/x-yanota-task')) return;
              e.preventDefault();
              e.dataTransfer.dropEffect = 'move';
              setOver(g.value);
            }}
            onDragLeave={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(null);
            }}
            onDrop={(e) => {
              setOver(null);
              const id = e.dataTransfer.getData('application/x-yanota-task');
              if (!droppable || !id) return;
              e.preventDefault();
              const task = g.tasks.find((t) => t.id === id);
              if (!task) void setStatus(id, g.value);
            }}
          >
            <header className="kanban-head">
              <StatusBadge label={g.label} color={g.color} />
              <span className="muted small">{g.tasks.length}</span>
            </header>
            <div className="kanban-cards">
              {g.tasks.map((t) => (
                <article
                  key={t.id}
                  className="kanban-card"
                  draggable
                  onDragStart={(e) => {
                    e.dataTransfer.setData('application/x-yanota-task', t.id);
                    e.dataTransfer.effectAllowed = 'move';
                  }}
                >
                  <ObjectChip obj={t} />
                  <div className="kanban-meta">
                    <DueDate task={t} />
                    <RefChips task={t} refs={refs} />
                    <TagList ids={t.props.tags} />
                  </div>
                  <select
                    className="kanban-move"
                    aria-label={`Status of ${t.title || 'Untitled'}`}
                    value={taskStatus(t.props)}
                    onChange={(e) => void setStatus(t.id, e.target.value)}
                  >
                    {TASK_STATUSES.map((s) => (
                      <option key={s.value} value={s.value}>
                        {s.label}
                      </option>
                    ))}
                    {!TASK_STATUSES.some((s) => s.value === taskStatus(t.props)) && <option value={taskStatus(t.props)}>{taskStatus(t.props)}</option>}
                  </select>
                </article>
              ))}
              {g.tasks.length === 0 && <p className="muted small kanban-empty">{droppable ? 'Drop tasks here' : 'No tasks'}</p>}
            </div>
          </section>
        );
      })}
    </div>
  );
}

/** Tasks that have every one of `tags` (all tasks when `tags` is empty). */
export function filterByTags(tasks: StoredObject[], tags: string[]): StoredObject[] {
  if (!tags.length) return tasks;
  return tasks.filter((t) => {
    const own = Array.isArray(t.props.tags) ? t.props.tags : [];
    return tags.every((id) => own.includes(id));
  });
}

/** Toggle buttons for the tags used by the tasks; a task must have all selected tags to be shown. */
function TagFilter({ tasks, selected, onChange, shown }: { tasks: StoredObject[]; selected: string[]; onChange: (tags: string[]) => void; shown: number }) {
  const used = [...new Set(tasks.flatMap((t) => (Array.isArray(t.props.tags) ? t.props.tags : [])))];
  const ids = [...new Set([...used, ...selected])];
  const tags = useObjectsById(ids);
  const options = ids
    .map((id) => tags.get(id))
    .filter((t): t is StoredObject => !!t)
    .sort((a, b) => a.title.localeCompare(b.title));
  // A selected tag can be missing (deleted, or no longer on any task); Clear must stay reachable then.
  if (!options.length && !selected.length) return null;
  const toggle = (id: string) => onChange(selected.includes(id) ? selected.filter((x) => x !== id) : [...selected, id]);
  return (
    <div className="tag-filter" role="group" aria-label="Filter by tag">
      <span className="muted small">Filter by tag:</span>
      {options.map((t) => (
        <button
          key={t.id}
          className={`tag-pill tag-toggle ${selected.includes(t.id) ? 'on' : ''}`}
          aria-pressed={selected.includes(t.id)}
          style={{ '--tag-color': tagColor(t.props.color) } as React.CSSProperties}
          onClick={() => toggle(t.id)}
        >
          #{t.title}
        </button>
      ))}
      {selected.length > 0 && (
        <>
          <span className="muted small">
            {shown} of {tasks.length} task{tasks.length === 1 ? '' : 's'}
          </span>
          <button className="link-btn" onClick={() => onChange([])}>
            Clear
          </button>
        </>
      )}
    </div>
  );
}
