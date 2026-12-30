import {
  addDays,
  addMonths,
  endOfMonth,
  endOfWeek,
  format,
  isSameMonth,
  startOfMonth,
  startOfWeek,
} from 'date-fns';
import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { db, repo } from '../app';
import type { StoredObject } from '../core/db';
import { isEmptyDaily, todayISO } from '../core/repo';
import { dailyId, getType } from '../core/types';
import { TASK_DRAG_TYPE } from './common';

/** `iso` (YYYY-MM-DD) moved by `days` calendar days. */
export function shiftDate(iso: string, days: number): string {
  return todayISO(addDays(new Date(`${iso}T12:00:00`), days));
}

const KEY_DAYS: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };

function setDue(id: string, due: string) {
  return repo.update(id, { props: { due } });
}

export function CalendarView() {
  const [month, setMonth] = useState(() => startOfMonth(new Date()));
  const navigate = useNavigate();
  const [over, setOver] = useState<string | null>(null);
  /** A task moved with the keyboard: refocused once it shows in its new day. */
  const [focusTask, setFocusTask] = useState<{ id: string; due: string } | null>(null);
  const gridStart = startOfWeek(month, { weekStartsOn: 1 });
  const gridEnd = endOfWeek(endOfMonth(month), { weekStartsOn: 1 });
  const from = todayISO(gridStart);
  const to = todayISO(gridEnd);

  const items = useLiveQuery(
    () =>
      db.objects
        .where('calDates')
        .between(from, to, true, true)
        .distinct()
        .filter((o) => !o.deleted)
        .toArray(),
    [from, to],
  );

  const byDay = new Map<string, StoredObject[]>();
  for (const o of items ?? []) for (const d of o.calDates) byDay.set(d, [...(byDay.get(d) ?? []), o]);

  const days: Date[] = [];
  for (let d = gridStart; d <= gridEnd; d = addDays(d, 1)) days.push(d);
  const today = todayISO();

  useEffect(() => {
    if (!focusTask) return;
    const el = document.querySelector<HTMLElement>(`[data-date="${focusTask.due}"] [data-task-id="${focusTask.id}"]`);
    if (el) {
      el.focus();
      setFocusTask(null);
    }
  }, [focusTask, items]);

  const moveByKey = (e: React.KeyboardEvent, task: StoredObject) => {
    const days = KEY_DAYS[e.key];
    if (!e.shiftKey || !days || typeof task.props.due !== 'string') return;
    e.preventDefault();
    // A repeated key press can arrive before the previous move has re-rendered `task`.
    const base = focusTask?.id === task.id ? focusTask.due : task.props.due.slice(0, 10);
    const due = shiftDate(base, days);
    if (due < from || due > to) setMonth(startOfMonth(new Date(`${due}T12:00:00`)));
    setFocusTask({ id: task.id, due });
    void setDue(task.id, due);
  };

  return (
    <div className="page wide">
      <div className="page-head">
        <h1>🗓️ {format(month, 'MMMM yyyy')}</h1>
        <span className="spacer" />
        <button onClick={() => setMonth((m) => addMonths(m, -1))}>‹</button>
        <button onClick={() => setMonth(startOfMonth(new Date()))}>Today</button>
        <button onClick={() => setMonth((m) => addMonths(m, 1))}>›</button>
      </div>
      <div className="calendar">
        {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((d) => (
          <div key={d} className="cal-dow">
            {d}
          </div>
        ))}
        {days.map((d) => {
          const iso = todayISO(d);
          const list = (byDay.get(iso) ?? []).sort(order);
          const hasDaily = list.some((o) => o.type === 'daily' && !isEmptyDaily(o));
          return (
            <div
              key={iso}
              className={`cal-day ${isSameMonth(d, month) ? '' : 'other'} ${iso === today ? 'today' : ''} ${over === iso ? 'drop-target' : ''}`}
              data-date={iso}
              onDoubleClick={() => navigate(`/o/${dailyId(iso)}`)}
              onDragOver={(e) => {
                if (!e.dataTransfer.types.includes(TASK_DRAG_TYPE)) return;
                e.preventDefault();
                e.dataTransfer.dropEffect = 'move';
                setOver(iso);
              }}
              onDragLeave={(e) => {
                if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(null);
              }}
              onDrop={(e) => {
                setOver(null);
                const id = e.dataTransfer.getData(TASK_DRAG_TYPE);
                if (!id) return;
                e.preventDefault();
                if (!list.some((o) => o.id === id)) void setDue(id, iso);
              }}
            >
              <Link to={`/o/${dailyId(iso)}`} className={`cal-num ${hasDaily ? 'has-daily' : ''}`} title="Open daily note">
                {format(d, 'd')}
              </Link>
              {list
                .filter((o) => o.type !== 'daily')
                .map((o) => (
                  <Link
                    key={o.id}
                    to={`/o/${o.id}`}
                    className={`cal-item ${o.type === 'task' && o.props.status === 'done' ? 'done' : ''}`}
                    style={{ '--type-color': getType(o.type).color } as React.CSSProperties}
                    {...(o.type === 'task' && {
                      'data-task-id': o.id,
                      title: 'Drag to another day, or press Shift + arrow keys, to change the due date',
                      'aria-keyshortcuts': 'Shift+ArrowLeft Shift+ArrowRight Shift+ArrowUp Shift+ArrowDown',
                      onDragStart: (e: React.DragEvent) => {
                        e.dataTransfer.setData(TASK_DRAG_TYPE, o.id);
                        e.dataTransfer.effectAllowed = 'move';
                      },
                      onKeyDown: (e: React.KeyboardEvent) => moveByKey(e, o),
                    })}
                  >
                    {getType(o.type).icon} {o.type === 'meeting' && typeof o.props.start === 'string' && o.props.start.length > 10 ? o.props.start.slice(11, 16) + ' ' : ''}
                    {o.title || 'Untitled'}
                  </Link>
                ))}
            </div>
          );
        })}
      </div>
      <p className="muted small">
        Click a day number to open its daily note. Meetings appear on their start date, tasks and projects on their due date;
        drag a task to another day (or press Shift + arrow keys on it) to change its due date.
        Meetings can also be copied to Google Calendar (Settings → Meetings in Google Calendar).
      </p>
    </div>
  );
}

const RANK: Record<string, number> = { meeting: 0, task: 1, project: 2 };
const isDone = (o: StoredObject) => (o.props.status === 'done' ? 1 : 0);
/** Meetings (by time), then open tasks, then projects; done items last; ties by title. */
function order(a: StoredObject, b: StoredObject) {
  return (
    isDone(a) - isDone(b) ||
    (RANK[a.type] ?? 9) - (RANK[b.type] ?? 9) ||
    String(a.props.start ?? '').localeCompare(String(b.props.start ?? '')) ||
    a.title.localeCompare(b.title)
  );
}
