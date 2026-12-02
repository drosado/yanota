import { useLiveQuery } from 'dexie-react-hooks';
import { Link } from 'react-router-dom';
import { db } from '../app';
import type { StoredObject } from '../core/db';
import { getType, tagColor, type YObject } from '../core/types';

/** Drag-and-drop data type carrying a task id (Kanban board, calendar). */
export const TASK_DRAG_TYPE = 'application/x-yanota-task';

export function ObjectChip({ obj, onRemove }: { obj: Pick<YObject, 'id' | 'type' | 'title'>; onRemove?: () => void }) {
  const t = getType(obj.type);
  return (
    <span className="chip" style={{ '--type-color': t.color } as React.CSSProperties}>
      <Link to={`/o/${obj.id}`}>
        <span className="chip-icon">{t.icon}</span>
        {obj.title || 'Untitled'}
      </Link>
      {onRemove && (
        <button className="chip-x" onClick={onRemove} title="Remove">
          ×
        </button>
      )}
    </span>
  );
}

/** A tag as a colored "#name" pill linking to the tag's page. */
export function TagPill({ tag, onRemove }: { tag: Pick<YObject, 'id' | 'title' | 'props'>; onRemove?: () => void }) {
  return (
    <span className="tag-pill" style={{ '--tag-color': tagColor(tag.props.color) } as React.CSSProperties}>
      <Link to={`/o/${tag.id}`}>#{tag.title || 'untitled'}</Link>
      {onRemove && (
        <button className="chip-x" onClick={onRemove} title={`Remove tag ${tag.title}`}>
          ×
        </button>
      )}
    </span>
  );
}

/** A coloured status label (e.g. a task's state). */
export function StatusBadge({ label, color }: { label: string; color: string }) {
  return (
    <span className="status-badge" style={{ '--status-color': color } as React.CSSProperties}>
      {label}
    </span>
  );
}

/** Pills for an object's tags (ids that don't resolve to a tag are skipped). */
export function TagList({ ids }: { ids: unknown }) {
  const list = Array.isArray(ids) ? (ids as string[]) : [];
  const tags = useObjectsById(list);
  if (!list.length) return null;
  return (
    <span className="tag-list">
      {list.map((id) => {
        const t = tags.get(id);
        return t ? <TagPill key={id} tag={t} /> : null;
      })}
    </span>
  );
}

/** Live list of (non-deleted) objects, optionally restricted to some types. */
export function useObjects(types?: string[]): StoredObject[] | undefined {
  const key = types?.join(',') ?? '';
  return useLiveQuery(async () => {
    const rows = types?.length ? await db.objects.where('type').anyOf(types).toArray() : await db.objects.toArray();
    return rows.filter((o) => !o.deleted);
  }, [key]);
}

export function useObjectsById(ids: string[]): Map<string, StoredObject> {
  const key = ids.join(',');
  const rows = useLiveQuery(() => db.objects.bulkGet(ids), [key]) ?? [];
  const m = new Map<string, StoredObject>();
  for (const r of rows) if (r && !r.deleted) m.set(r.id, r);
  return m;
}

export function formatDateTime(v: string | null | undefined): string {
  if (!v) return '';
  const d = new Date(v.length === 10 ? `${v}T12:00:00` : v);
  if (Number.isNaN(d.getTime())) return v;
  return v.length === 10
    ? d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })
    : d.toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
}
