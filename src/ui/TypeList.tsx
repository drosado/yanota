import { useNavigate, useParams } from 'react-router-dom';
import { repo } from '../app';
import type { StoredObject } from '../core/db';
import { todayISO } from '../core/repo';
import { getType } from '../core/types';
import { formatDateTime, ObjectChip, TagList, useObjects, useObjectsById } from './common';

export function TypeList() {
  const { type = 'note' } = useParams();
  const t = getType(type);
  const rows = useObjects([type]);
  const navigate = useNavigate();

  const sorted = [...(rows ?? [])].sort((a, b) => {
    if (type === 'daily') return String(b.props.date).localeCompare(String(a.props.date));
    if (type === 'meeting') return String(b.props.start ?? '').localeCompare(String(a.props.start ?? ''));
    if (type === 'task') return (a.props.due ? String(a.props.due) : '9999').localeCompare(b.props.due ? String(b.props.due) : '9999');
    return b.updated.localeCompare(a.updated);
  });

  return (
    <div className="page" style={{ '--type-color': t.color } as React.CSSProperties}>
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
        <TaskBoard tasks={sorted} />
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

function TaskBoard({ tasks }: { tasks: StoredObject[] }) {
  const refs = useObjectsById([...new Set(tasks.flatMap((t) => [t.props.project, t.props.assignee].filter((x): x is string => typeof x === 'string')))]);
  const today = todayISO();
  const groups: [string, string][] = [
    ['todo', 'To do'],
    ['doing', 'In progress'],
    ['done', 'Done'],
  ];
  return (
    <div className="task-board">
      {groups.map(([status, label]) => {
        const items = tasks.filter((t) => (t.props.status ?? 'todo') === status);
        return (
          <section key={status} className="section">
            <h3>
              {label} <span className="muted">({items.length})</span>
            </h3>
            <ul className="obj-list">
              {items.map((t) => {
                const due = t.props.due as string | undefined;
                return (
                  <li key={t.id} className={status === 'done' ? 'done' : ''}>
                    <input
                      type="checkbox"
                      checked={status === 'done'}
                      onChange={(e) => repo.update(t.id, { props: { status: e.target.checked ? 'done' : 'todo' } })}
                    />
                    <ObjectChip obj={t} />
                    <TagList ids={t.props.tags} />
                    {due && <span className={`due ${status !== 'done' && due < today ? 'overdue' : ''}`}>📅 {formatDateTime(due)}</span>}
                    {[t.props.project, t.props.assignee].map((id) => {
                      const o = typeof id === 'string' ? refs.get(id) : undefined;
                      return o ? <ObjectChip key={o.id} obj={o} /> : null;
                    })}
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}
    </div>
  );
}
