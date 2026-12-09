import { useEffect, useState, useSyncExternalStore } from 'react';
import { calendarRules } from '../app';
import type { CalendarRules, CalendarTarget } from '../core/calendarRules';
import { GoogleApi, type GoogleCalendar } from '../core/google';
import { useObjects } from './common';
import { useCalendarSync } from './calendarSync';
import { isExpired, useGoogleAccounts } from './googleAccounts';

const keyOf = (t: Pick<CalendarTarget, 'account' | 'calendar'>) => `${t.account}\n${t.calendar}`;

function useRules(): CalendarRules {
  return useSyncExternalStore(
    (l) => calendarRules.subscribe(l),
    () => calendarRules.value,
  );
}

/** Writable calendars of every connected account with a valid token. */
function useCalendars(): CalendarTarget[] {
  const accounts = useGoogleAccounts();
  const [found, setFound] = useState<Record<string, GoogleCalendar[]>>({});
  const valid = accounts.filter((a) => !isExpired(a));
  const key = valid.map((a) => a.email + a.accessToken).join(',');
  useEffect(() => {
    let alive = true;
    for (const a of valid) {
      new GoogleApi(a.accessToken)
        .calendars()
        .then((cals) => alive && setFound((f) => ({ ...f, [a.email]: cals })))
        .catch(() => {});
    }
    return () => {
      alive = false;
    };
    // `key` changes exactly when the valid accounts or their tokens do.
  }, [key]);
  return valid.flatMap((a) => (found[a.email] ?? []).map((c) => ({ account: a.email, calendar: c.id, calendarName: c.name })));
}

/** A calendar picker; a saved target whose account is not connected here is still shown. */
function CalendarSelect({ label, value, options, onChange, none }: { label: string; value: CalendarTarget | null; options: CalendarTarget[]; onChange: (t: CalendarTarget | null) => void; none?: string }) {
  const all = value && !options.some((o) => keyOf(o) === keyOf(value)) ? [value, ...options] : options;
  return (
    <select aria-label={label} value={value ? keyOf(value) : ''} onChange={(e) => onChange(all.find((o) => keyOf(o) === e.target.value) ?? null)}>
      {none !== undefined && <option value="">{none}</option>}
      {all.map((o) => (
        <option key={keyOf(o)} value={keyOf(o)}>
          {o.calendarName} — {o.account}
        </option>
      ))}
    </select>
  );
}

/** Settings → Meetings in Google Calendar: tag → calendar rules and the default calendar. */
export function CalendarSettings() {
  const accounts = useGoogleAccounts();
  const rules = useRules();
  const calendars = useCalendars();
  const tags = [...(useObjects(['tag']) ?? [])].sort((a, b) => a.title.localeCompare(b.title));
  const status = useCalendarSync();
  const [newTag, setNewTag] = useState('');
  const [newTarget, setNewTarget] = useState<CalendarTarget | null>(null);
  if (!accounts.length && !rules.rules.length && !rules.fallback) return null;

  const set = (next: CalendarRules) => calendarRules.update(next);
  const tagName = (id: string) => tags.find((t) => t.id === id)?.title ?? '(deleted tag)';
  const unused = tags.filter((t) => !rules.rules.some((r) => r.tag === t.id));

  return (
    <section className="section">
      <h3>Meetings in Google Calendar</h3>
      <p className="muted">
        Meetings with a start time are copied to Google Calendar: to the calendar of the first rule whose tag the meeting has, otherwise
        to the default calendar. Editing a meeting in yanota updates its event; changes made in Google are not copied back. These rules are
        shared by your devices through Dropbox.
      </p>
      <div className="prop">
        <label>Default calendar</label>
        <div className="prop-value">
          <CalendarSelect label="Default calendar" value={rules.fallback} options={calendars} none="None: only meetings matching a rule" onChange={(t) => set({ ...rules, fallback: t })} />
        </div>
      </div>
      <ul className="calendar-rules" aria-label="Calendar rules">
        {rules.rules.map((r, i) => (
          <li key={r.tag} className="row">
            <span className="rule-tag">#{tagName(r.tag)}</span>
            <span className="muted">→</span>
            <CalendarSelect
              label={`Calendar for #${tagName(r.tag)}`}
              value={r}
              options={calendars}
              onChange={(t) => t && set({ ...rules, rules: rules.rules.map((x, j) => (j === i ? { tag: r.tag, ...t } : x)) })}
            />
            <button onClick={() => set({ ...rules, rules: rules.rules.filter((_, j) => j !== i) })}>Remove</button>
          </li>
        ))}
      </ul>
      <div className="row">
        <select aria-label="Tag for a new rule" value={newTag} onChange={(e) => setNewTag(e.target.value)}>
          <option value="">Tag…</option>
          {unused.map((t) => (
            <option key={t.id} value={t.id}>
              #{t.title}
            </option>
          ))}
        </select>
        <CalendarSelect label="Calendar for a new rule" value={newTarget} options={calendars} none="Calendar…" onChange={setNewTarget} />
        <button
          disabled={!newTag || !newTarget}
          onClick={() => {
            set({ ...rules, rules: [...rules.rules, { tag: newTag, ...newTarget! }] });
            setNewTag('');
            setNewTarget(null);
          }}
        >
          Add rule
        </button>
      </div>
      <p className="muted small" role="status" aria-label="Google Calendar status">
        {status.error
          ? `Google Calendar: ${status.error}`
          : status.waiting.length
            ? `Waiting for ${status.waiting.join(', ')}: reconnect ${status.waiting.length > 1 ? 'these accounts' : 'it'} above to copy the pending meetings.`
            : status.lastRun
              ? `Up to date (checked ${new Date(status.lastRun).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}).`
              : ''}
      </p>
    </section>
  );
}
