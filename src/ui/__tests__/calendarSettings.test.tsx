// @vitest-environment jsdom
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { calendarRules, repo } from '../../app';
import { NO_CALENDAR_RULES } from '../../core/calendarRules';
import { calendarSync } from '../calendarSync';
import { googleAccounts, setGoogleClientId } from '../googleAccounts';
import { renderAt, resetDb } from './helpers';

const HOUR = 3600_000;

/** Calendar list per account: token `tok-<email>`. Records event writes. */
function fakeGoogle() {
  const writes: string[] = [];
  vi.stubGlobal('fetch', vi.fn(async (input: string, init: RequestInit = {}) => {
    const url = new URL(input);
    const email = (new Headers(init.headers).get('Authorization') ?? '').replace('Bearer tok-', '');
    if (url.pathname.endsWith('/calendarList')) {
      return new Response(JSON.stringify({ items: [{ id: `${email}-main`, summary: email.includes('work') ? 'Team' : 'Family', primary: true }] }));
    }
    writes.push(`${init.method} ${decodeURIComponent(url.pathname)}`);
    return new Response(JSON.stringify({ id: 'ev1' }), { headers: { 'Content-Type': 'application/json' } });
  }));
  return writes;
}

beforeEach(async () => {
  await resetDb();
  localStorage.clear();
  googleAccounts.reload();
  calendarRules.reload();
  setGoogleClientId('test-client');
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('Settings → Meetings in Google Calendar', () => {
  it('is hidden until a Google account is connected', async () => {
    renderAt('/settings');
    await screen.findByRole('heading', { name: 'Google accounts' });
    expect(screen.queryByRole('heading', { name: 'Meetings in Google Calendar' })).not.toBeInTheDocument();
  });

  it('sets the default calendar and adds, changes and removes tag rules; the rules are queued for upload', async () => {
    fakeGoogle();
    googleAccounts.put({ email: 'me@gmail.com', accessToken: 'tok-me@gmail.com', expiresAt: Date.now() + HOUR });
    googleAccounts.put({ email: 'me@work.example', accessToken: 'tok-me@work.example', expiresAt: Date.now() + HOUR });
    const work = await repo.ensureTag('work');
    const user = userEvent.setup();
    renderAt('/settings');
    const fallback = await screen.findByRole('combobox', { name: 'Default calendar' });
    await waitFor(() => expect(within(fallback).getAllByRole('option').map((o) => o.textContent)).toEqual(['None: only meetings matching a rule', 'Family — me@gmail.com', 'Team — me@work.example']));
    await user.selectOptions(fallback, 'Family — me@gmail.com');
    expect(calendarRules.value.fallback).toEqual({ account: 'me@gmail.com', calendar: 'me@gmail.com-main', calendarName: 'Family' });

    const add = screen.getByRole('button', { name: 'Add rule' });
    expect(add).toBeDisabled();
    await user.selectOptions(screen.getByRole('combobox', { name: 'Tag for a new rule' }), '#work');
    await user.selectOptions(screen.getByRole('combobox', { name: 'Calendar for a new rule' }), 'Team — me@work.example');
    await user.click(add);
    expect(calendarRules.value.rules).toEqual([{ tag: work.id, account: 'me@work.example', calendar: 'me@work.example-main', calendarName: 'Team' }]);
    expect(calendarRules.unsent).toBe(true);
    const rule = within(screen.getByRole('list', { name: 'Calendar rules' })).getByRole('listitem');
    expect(rule).toHaveTextContent('#work');
    await user.selectOptions(within(rule).getByRole('combobox', { name: 'Calendar for #work' }), 'Family — me@gmail.com');
    expect(calendarRules.value.rules[0]).toMatchObject({ account: 'me@gmail.com' });
    await user.click(within(rule).getByRole('button', { name: 'Remove' }));
    expect(calendarRules.value.rules).toEqual([]);
  });

  it('a rule for an account not connected here is still shown; pending meetings say which account to reconnect', async () => {
    fakeGoogle();
    googleAccounts.put({ email: 'me@gmail.com', accessToken: 'tok-me@gmail.com', expiresAt: 0 }); // expired
    const work = await repo.ensureTag('work');
    calendarRules.update({ ...NO_CALENDAR_RULES, rules: [{ tag: work.id, account: 'me@gmail.com', calendar: 'x', calendarName: 'Family' }] });
    await repo.create('meeting', 'Planning', { props: { start: '2026-12-10T09:00', tags: [work.id] } });
    renderAt('/settings');
    expect(await screen.findByRole('combobox', { name: 'Calendar for #work' })).toHaveDisplayValue('Family — me@gmail.com');
    await calendarSync.runNow();
    expect(await screen.findByRole('status', { name: 'Google Calendar status' })).toHaveTextContent('Waiting for me@gmail.com: reconnect it above');
  });
});

describe('meeting page: Google Calendar line', () => {
  it('is absent while Google Calendar is not in use', async () => {
    const m = await repo.create('meeting', 'Quiet', { props: { start: '2026-12-10T09:00' } });
    renderAt(`/o/${m.id}`);
    await screen.findByDisplayValue('Quiet');
    expect(screen.queryByRole('status', { name: 'Google Calendar' })).not.toBeInTheDocument();
  });

  it('says why a meeting is not copied: no start, no matching calendar, or an account not connected here', async () => {
    googleAccounts.put({ email: 'me@gmail.com', accessToken: 'tok-me@gmail.com', expiresAt: Date.now() + HOUR });
    const work = await repo.ensureTag('work');
    calendarRules.update({ rules: [{ tag: work.id, account: 'me@work.example', calendar: 'team', calendarName: 'Team' }], fallback: null });
    const untimed = await repo.create('meeting', 'Someday', {});
    const loose = await repo.create('meeting', 'Untagged', { props: { start: '2026-12-10T09:00' } });
    const elsewhere = await repo.create('meeting', 'Work thing', { props: { start: '2026-12-10T09:00', tags: [work.id] } });
    const line = async (id: string) => {
      const view = renderAt(`/o/${id}`);
      const text = (await screen.findByRole('status', { name: 'Google Calendar' })).textContent;
      view.unmount();
      return text;
    };
    expect(await line(untimed.id)).toBe('📅 Not in Google Calendar: no start time');
    expect(await line(loose.id)).toBe('📅 Not in Google Calendar: no rule matches its tags and there is no default calendar');
    expect(await line(elsewhere.id)).toBe('📅 Goes to Team (me@work.example), which is not connected in this browser');
  });

  it('a pushed meeting whose attendees changed is shown as being copied again', async () => {
    fakeGoogle();
    googleAccounts.put({ email: 'me@gmail.com', accessToken: 'tok-me@gmail.com', expiresAt: Date.now() + HOUR });
    calendarRules.update({ rules: [], fallback: { account: 'me@gmail.com', calendar: 'fam', calendarName: 'Family' } });
    const ada = await repo.create('person', 'Ada');
    const m = await repo.create('meeting', 'Tea', { props: { start: '2026-12-10T16:00' } });
    await calendarSync.runNow();
    await repo.update(m.id, { props: { attendees: [ada.id] } });
    renderAt(`/o/${m.id}`);
    const line = await screen.findByRole('status', { name: 'Google Calendar' });
    await waitFor(() => expect(line).toHaveTextContent('Being copied to Google Calendar: Family (me@gmail.com)'));
  });

  it('says where the meeting goes, and that it is in the calendar once pushed', async () => {
    fakeGoogle();
    googleAccounts.put({ email: 'me@gmail.com', accessToken: 'tok-me@gmail.com', expiresAt: Date.now() + HOUR });
    calendarRules.update({ rules: [], fallback: { account: 'me@gmail.com', calendar: 'fam', calendarName: 'Family' } });
    const m = await repo.create('meeting', 'Dinner', { props: { start: '2026-12-10T20:00' } });
    renderAt(`/o/${m.id}`);
    const line = await screen.findByRole('status', { name: 'Google Calendar' });
    expect(line).toHaveTextContent('Being copied to Google Calendar: Family (me@gmail.com)');
    await calendarSync.runNow();
    await waitFor(() => expect(line).toHaveTextContent('In Google Calendar: Family (me@gmail.com)'));
    googleAccounts.put({ email: 'me@gmail.com', accessToken: 'tok-me@gmail.com', expiresAt: 0 });
    await repo.update(m.id, { title: 'Dinner at 8' });
    await waitFor(() => expect(line).toHaveTextContent('Waiting for Google Calendar: reconnect me@gmail.com in Settings'));
  });
});
