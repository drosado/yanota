import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { db, repo } from '../app';
import type { StoredObject } from '../core/db';
import { dailyDate, formatDailyTitle, todayISO, virtualDaily } from '../core/repo';
import { dailyId, getType, type YObject } from '../core/types';
import { ObjectChip, TagPill } from './common';
import { Editor } from './Editor';
import { createPendingSaves, PendingSavesContext, useCancelOnDelete } from './pendingSaves';
import { MeetingCalendarStatus } from './MeetingCalendarStatus';
import { PropertiesPanel } from './PropertiesPanel';

export function ObjectPage() {
  const { id = '' } = useParams();
  const live = useLiveQuery(async () => ({ id, obj: await repo.get(id) }), [id]);
  // Right after navigating, useLiveQuery still returns the previous object until the new
  // query resolves: never show (or let the user edit) the old object under the new URL.
  const res = live?.id === id ? live : undefined;

  // A day without a daily note shows an unsaved one; the first edit creates it (Repo.update).
  const date = dailyDate(id);

  if (!res) return null;
  if (!res.obj && !date) return <div className="page empty-page">This object doesn’t exist (anymore).</div>;
  return <ObjectView key={id} obj={res.obj ?? virtualDaily(date!)} saved={!!res.obj} />;
}

function ObjectView({ obj, saved }: { obj: YObject; saved: boolean }) {
  const t = getType(obj.type);
  const navigate = useNavigate();
  const [pendingSaves] = useState(createPendingSaves);

  // Leaving a daily note that ended up empty deletes it.
  useEffect(() => {
    if (obj.type !== 'daily') return;
    return () => {
      void repo.removeIfEmptyDaily(obj.id);
    };
  }, [obj.id, obj.type]);

  const remove = async () => {
    const tagged = obj.type === 'tag' ? (await repo.taggedWith(obj.id)).length : 0;
    const extra = tagged ? ` It will be removed from ${tagged} object${tagged === 1 ? '' : 's'}.` : '';
    if (!confirm(`Delete ${t.label.toLowerCase()} “${obj.title}”?${extra}`)) return;
    // A save landing after the delete would re-create a daily note.
    pendingSaves.cancelAll();
    await repo.remove(obj.id);
    navigate(-1);
  };

  return (
    <PendingSavesContext.Provider value={pendingSaves}>
      <div className="page" style={{ '--type-color': t.color } as React.CSSProperties}>
        <div className="page-head">
          <Link to={`/type/${t.name}`} className="type-badge">
            {t.icon} {t.label}
          </Link>
          {obj.type === 'daily' && typeof obj.props.date === 'string' && <DailyNav date={obj.props.date} />}
          <span className="spacer" />
          <Link className="link-btn" to={`/graph?focus=${obj.id}`}>
            🕸️ Graph
          </Link>
          {saved && (
            <button className="link-btn danger" onClick={remove}>
              Delete
            </button>
          )}
        </div>
        <TitleInput obj={obj} />
        <PropertiesPanel obj={obj} />
        {obj.type === 'meeting' && <MeetingCalendarStatus meeting={obj} />}
        <Editor obj={obj} />
        {obj.type === 'notebook' && <NotebookContents notebook={obj} />}
        {obj.type === 'tag' && <TaggedObjects tag={obj} />}
        <Backlinks id={obj.id} excludeTagged={obj.type === 'tag'} />
      </div>
    </PendingSavesContext.Provider>
  );
}

function TitleInput({ obj }: { obj: YObject }) {
  const [v, setV] = useState(obj.title);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const pending = useRef<string | null>(null);
  const editing = useRef(false);
  useEffect(() => {
    if (!editing.current) setV(obj.title);
  }, [obj.title]);

  // Save after a pause in typing, and immediately when leaving the field or the page
  // (a pending debounce would otherwise be lost on reload/close).
  const flush = () => {
    clearTimeout(timer.current);
    if (pending.current !== null) {
      void repo.update(obj.id, { title: pending.current });
      pending.current = null;
    }
  };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => flush, []);
  useCancelOnDelete(() => {
    clearTimeout(timer.current);
    pending.current = null;
  });

  return (
    <input
      className="title-input"
      value={v}
      placeholder="Untitled"
      autoFocus={!obj.title}
      onFocus={() => (editing.current = true)}
      onBlur={() => {
        editing.current = false;
        flush();
      }}
      onChange={(e) => {
        setV(e.target.value);
        pending.current = e.target.value;
        clearTimeout(timer.current);
        timer.current = setTimeout(flush, 400);
      }}
    />
  );
}

function shiftDate(date: string, days: number): string {
  const d = new Date(`${date}T12:00:00`);
  d.setDate(d.getDate() + days);
  return todayISO(d);
}

function DailyNav({ date }: { date: string }) {
  return (
    <span className="daily-nav">
      <Link to={`/o/${dailyId(shiftDate(date, -1))}`} title={formatDailyTitle(shiftDate(date, -1))}>
        ‹
      </Link>
      <Link to={`/o/${dailyId(todayISO())}`}>Today</Link>
      <Link to={`/o/${dailyId(shiftDate(date, 1))}`} title={formatDailyTitle(shiftDate(date, 1))}>
        ›
      </Link>
    </span>
  );
}

function NotebookContents({ notebook }: { notebook: YObject }) {
  const navigate = useNavigate();
  const notes = useLiveQuery(
    () => db.objects.where('links').equals(notebook.id).filter((o) => !o.deleted && o.props.notebook === notebook.id).toArray(),
    [notebook.id],
  );
  return (
    <section className="section">
      <h3>
        Notes in this notebook
        <button
          className="link-btn"
          onClick={async () => navigate(`/o/${(await repo.create('note', '', { props: { notebook: notebook.id } })).id}`)}
        >
          ＋ New note
        </button>
      </h3>
      <ul className="obj-list">
        {notes
          ?.sort((a, b) => b.updated.localeCompare(a.updated))
          .map((n) => (
            <li key={n.id}>
              <ObjectChip obj={n} />
              <span className="muted">{new Date(n.updated).toLocaleDateString()}</span>
            </li>
          ))}
        {notes?.length === 0 && <li className="muted">No notes yet.</li>}
      </ul>
    </section>
  );
}

/** The line of `body` that links to `id`, with Markdown links reduced to their text. */
function context(body: string, id: string): string | null {
  const line = body.split('\n').find((l) => l.includes(`yanota:${id}`));
  if (!line) return null;
  return line
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/^[\s>*#-]+|\*\*|__/g, '')
    .trim();
}

const hasTag = (o: StoredObject, tagId: string) => Array.isArray(o.props.tags) && o.props.tags.includes(tagId);

function groupByType(rows: StoredObject[]): [string, StoredObject[]][] {
  const byType = new Map<string, StoredObject[]>();
  for (const r of [...rows].sort((a, b) => a.title.localeCompare(b.title))) byType.set(r.type, [...(byType.get(r.type) ?? []), r]);
  return [...byType];
}

/** On a tag's page: everything that carries the tag, grouped by type. */
function TaggedObjects({ tag }: { tag: YObject }) {
  const rows = useLiveQuery(() => db.objects.where('links').equals(tag.id).filter((o) => !o.deleted && hasTag(o, tag.id)).toArray(), [tag.id]);
  if (!rows) return null;
  return (
    <section className="section tagged">
      <h3>
        Tagged <TagPill tag={tag} /> <span className="muted">({rows.length})</span>
      </h3>
      {rows.length === 0 && <p className="muted">Nothing has this tag yet. Add it from the Tags field of any object.</p>}
      {groupByType(rows).map(([type, objs]) => (
        <div key={type} className="backlink-group">
          <div className="muted small">{getType(type).plural}</div>
          <ul className="obj-list">
            {objs.map((o) => (
              <li key={o.id}>
                <ObjectChip obj={o} />
              </li>
            ))}
          </ul>
        </div>
      ))}
    </section>
  );
}

function Backlinks({ id, excludeTagged = false }: { id: string; excludeTagged?: boolean }) {
  const rows = useLiveQuery(
    () => db.objects.where('links').equals(id).filter((o) => !o.deleted && !(excludeTagged && hasTag(o, id))).toArray(),
    [id, excludeTagged],
  );
  if (!rows?.length) return null;
  return (
    <section className="section backlinks">
      <h3>Linked from ({rows.length})</h3>
      {groupByType(rows).map(([type, objs]) => (
        <div key={type} className="backlink-group">
          <div className="muted small">{getType(type).plural}</div>
          <ul className="obj-list">
            {objs.map((o) => {
              const ctx = context(o.body, id);
              return (
                <li key={o.id}>
                  <ObjectChip obj={o} />
                  {ctx && <span className="muted ctx">{ctx}</span>}
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </section>
  );
}
