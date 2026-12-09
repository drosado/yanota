import { useSyncExternalStore } from 'react';
import { calendarRules } from '../app';
import { meetingCalendarState } from '../core/calendarPush';
import type { YObject } from '../core/types';
import { useObjectsById } from './common';
import { isExpired, useGoogleAccounts } from './googleAccounts';

/** One line on a meeting's page: whether and where it is copied to Google Calendar. */
export function MeetingCalendarStatus({ meeting }: { meeting: YObject }) {
  const accounts = useGoogleAccounts();
  const rules = useSyncExternalStore((l) => calendarRules.subscribe(l), () => calendarRules.value);
  const attendeeIds = Array.isArray(meeting.props.attendees) ? meeting.props.attendees : [];
  const people = useObjectsById(attendeeIds);
  if (!accounts.length && !rules.rules.length && !rules.fallback) return null; // Google Calendar not in use

  const attendees = attendeeIds.map((id) => people.get(id)?.title).filter((n): n is string => !!n);
  const state = meetingCalendarState(meeting, rules, attendees, (email) => {
    const a = accounts.find((x) => x.email.toLowerCase() === email.toLowerCase());
    return !a ? 'absent' : isExpired(a) ? 'expired' : 'valid';
  });
  const where = 'target' in state ? `${state.target.calendarName} (${state.target.account})` : '';
  const text = {
    synced: `In Google Calendar: ${where}`,
    pending: `Being copied to Google Calendar: ${where}`,
    waiting: `Waiting for Google Calendar: reconnect ${'target' in state ? state.target.account : ''} in Settings to copy it to ${where}`,
    'not-connected': `Goes to ${where}, which is not connected in this browser`,
    'no-start': 'Not in Google Calendar: no start time',
    'no-calendar': 'Not in Google Calendar: no rule matches its tags and there is no default calendar',
  }[state.kind];
  return (
    <p className={`muted small meeting-calendar ${state.kind}`} role="status" aria-label="Google Calendar">
      📅 {text}
    </p>
  );
}
