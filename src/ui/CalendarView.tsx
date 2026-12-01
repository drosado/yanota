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
import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { db } from '../app';
import type { StoredObject } from '../core/db';
import { isEmptyDaily, todayISO } from '../core/repo';
import { dailyId, getType } from '../core/types';

export function CalendarView() {
  const [month, setMonth] = useState(() => startOfMonth(new Date()));
  const navigate = useNavigate();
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
              className={`cal-day ${isSameMonth(d, month) ? '' : 'other'} ${iso === today ? 'today' : ''}`}
              onDoubleClick={() => navigate(`/o/${dailyId(iso)}`)}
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
        Click a day number to open its daily note. Meetings appear on their start date, tasks and projects on their due date.
        Google Calendar sync is planned for phase 2.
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
