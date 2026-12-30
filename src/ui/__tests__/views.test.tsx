// @vitest-environment jsdom
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { addDays, format } from 'date-fns';
import { beforeEach, describe, expect, it } from 'vitest';
import { repo } from '../../app';
import { todayISO } from '../../core/repo';
import { renderAt, resetDb } from './helpers';

beforeEach(resetDb);
const location = () => screen.getByTestId('location').textContent;
const page = () => within(document.querySelector('.page') as HTMLElement);

describe('type lists', () => {
  it('lists objects of a type with a summary, and creates new ones', async () => {
    await repo.create('person', 'Anna', { props: { role: 'CFO', organization: 'ACME' } });
    await repo.create('note', 'not a person');
    const user = userEvent.setup();
    renderAt('/type/person');
    expect(await page().findByText('Anna')).toBeInTheDocument();
    expect(page().getByText('CFO · ACME')).toBeInTheDocument();
    expect(page().queryByText('not a person')).toBeNull();
    await user.click(page().getByRole('button', { name: /New person/ }));
    await waitFor(() => expect(location()).toMatch(/^\/o\//));
    expect(await repo.get(location()!.slice(3))).toMatchObject({ type: 'person', title: '' });
  });

  it('daily notes: newest first, no "new" button', async () => {
    await repo.daily('2026-01-01');
    await repo.daily('2026-02-01');
    renderAt('/type/daily');
    await page().findByText(/1 February 2026/);
    const titles = page().getAllByRole('link').map((a) => a.textContent);
    expect(titles[0]).toMatch(/February/);
    expect(page().queryByRole('button', { name: /New/ })).toBeNull();
  });

  it('meetings sorted by start (latest first) with the date shown', async () => {
    await repo.create('meeting', 'Early', { props: { start: '2026-01-01T09:00' } });
    await repo.create('meeting', 'Late', { props: { start: '2026-06-01T09:00' } });
    renderAt('/type/meeting');
    await page().findByText('Late');
    expect(page().getAllByRole('link').map((a) => a.textContent)).toEqual(['🤝Late', '🤝Early']);
  });

  it('projects show their status and due date', async () => {
    await repo.create('project', 'Launch', { props: { status: 'active', due: '2026-03-15' } });
    await repo.create('project', 'Idea', { props: { status: 'planned' } });
    renderAt('/type/project');
    expect(await page().findByText(/^active · due .*2026$/)).toBeInTheDocument();
    expect(page().getByText('planned')).toBeInTheDocument();
  });

  it('meetings without a start come after dated ones', async () => {
    await repo.create('meeting', 'Undated', {});
    await repo.create('meeting', 'Dated', { props: { start: '2026-01-01T09:00' } });
    renderAt('/type/meeting');
    await page().findByText('Dated');
    expect(page().getAllByRole('link').map((a) => a.textContent)).toEqual(['🤝Dated', '🤝Undated']);
  });

  it('empty state', async () => {
    renderAt('/type/project');
    expect(await page().findByText('Nothing here yet.')).toBeInTheDocument();
  });
});

describe('task board', () => {
  it('groups by status, sorts by due date, flags overdue, shows project/assignee', async () => {
    const yesterday = format(addDays(new Date(), -1), 'yyyy-MM-dd');
    const proj = await repo.create('project', 'Apollo');
    await repo.create('task', 'Later', { props: { due: '2099-01-01' } });
    await repo.create('task', 'Overdue', { props: { due: yesterday, project: proj.id } });
    await repo.create('task', 'No date');
    await repo.create('task', 'Busy', { props: { status: 'doing' } });
    await repo.create('task', 'Finished', { props: { status: 'done', due: yesterday } });
    renderAt('/type/task');
    const group = async (name: string) => within((await page().findByText(name, { selector: 'h3 .status-badge' })).closest('section')!);
    const todo = await group('To do');
    await todo.findByText('Overdue');
    expect(todo.getAllByRole('listitem').map((li) => li.querySelector('.chip a')!.textContent)).toEqual(['✅Overdue', '✅Later', '✅No date']);
    expect(todo.getByText(/📅/, { selector: '.overdue' })).toBeInTheDocument();
    expect(await todo.findByText('Apollo')).toBeInTheDocument();
    expect((await group('In progress')).getByText('Busy')).toBeInTheDocument();
    const done = await group('Done');
    expect(done.getByText('Finished')).toBeInTheDocument();
    expect(done.queryByText(/📅/, { selector: '.overdue' })).toBeNull(); // done tasks are never overdue
  });

  it('checkbox toggles done / todo', async () => {
    const t = await repo.create('task', 'Tick me');
    const user = userEvent.setup();
    renderAt('/type/task');
    await user.click(await page().findByRole('checkbox'));
    await waitFor(async () => expect((await repo.get(t.id))!.props.status).toBe('done'));
    await waitFor(() => expect(page().getByRole('checkbox')).toBeChecked());
    await user.click(page().getByRole('checkbox'));
    await waitFor(async () => expect((await repo.get(t.id))!.props.status).toBe('todo'));
  });
});

describe('calendar', () => {
  it('shows meetings, deadlines and daily notes on their days', async () => {
    const today = todayISO();
    const month = today.slice(0, 7);
    await repo.create('meeting', 'Standup', { props: { start: `${month}-15T09:30` } });
    await repo.create('task', 'Ship it', { props: { due: `${month}-15` } });
    await repo.create('task', 'Done thing', { props: { due: `${month}-15`, status: 'done' } });
    await repo.create('project', 'Launch', { props: { due: `${month}-20` } });
    await repo.create('note', 'Undated');
    await repo.update(`daily-${month}-03`, { body: 'wrote something' });
    await repo.daily(`${month}-04`); // exists but empty: not highlighted
    renderAt('/calendar');
    // By cell, not by link: on the matching day the sidebar's Today link has the same address.
    const cell = async (iso: string) => within(await waitFor(() => document.querySelector<HTMLElement>(`.calendar [data-date="${iso}"]`)!));
    const d15 = await cell(`${month}-15`);
    await d15.findByText(/Standup/);
    expect(d15.getAllByRole('link').map((a) => a.textContent)).toEqual(['15', '🤝 09:30 Standup', '✅ Ship it', '✅ Done thing']);
    expect(d15.getByText(/Done thing/)).toHaveClass('done');
    expect((await cell(`${month}-20`)).getByText(/Launch/)).toBeInTheDocument();
    expect((await cell(`${month}-03`)).getByText('3')).toHaveClass('has-daily');
    expect((await cell(`${month}-04`)).getByText('4')).not.toHaveClass('has-daily');
    expect(screen.queryByText(/Undated/)).toBeNull();
    expect(document.querySelector(`.calendar a[href="/o/daily-${today}"]`)!.closest('.cal-day')).toHaveClass('today');
  });

  it('navigates months and back to today', async () => {
    const user = userEvent.setup();
    renderAt('/calendar');
    const now = new Date();
    const title = (d: Date) => `🗓️ ${format(d, 'MMMM yyyy')}`;
    expect(await screen.findByRole('heading', { name: title(now) })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '›' }));
    await user.click(screen.getByRole('button', { name: '›' }));
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(format(new Date(now.getFullYear(), now.getMonth() + 2, 1), 'MMMM yyyy'));
    await user.click(screen.getByRole('button', { name: '‹' }));
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(format(new Date(now.getFullYear(), now.getMonth() + 1, 1), 'MMMM yyyy'));
    await user.click(screen.getByRole('button', { name: 'Today' }));
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(title(now).slice(3));
  });

  it('the grid is whole weeks starting on Monday', async () => {
    renderAt('/calendar');
    await screen.findByText('Mon');
    const days = document.querySelectorAll('.cal-day');
    expect(days.length % 7).toBe(0);
    expect(document.querySelectorAll('.cal-dow')[0]).toHaveTextContent('Mon');
  });

  it('clicking a day opens its daily note', async () => {
    const user = userEvent.setup();
    renderAt('/calendar');
    const iso = todayISO();
    await screen.findByText('Mon');
    await user.click(document.querySelector('.today .cal-num')!);
    expect(location()).toBe(`/o/daily-${iso}`);
  });
});

describe('sidebar & quick switcher', () => {
  it('lists notebooks alphabetically and creates notes / notebooks', async () => {
    await repo.create('notebook', 'Zeta');
    await repo.create('notebook', 'Alpha');
    const user = userEvent.setup();
    renderAt('/calendar');
    const nav = within(screen.getByRole('navigation'));
    await nav.findByText(/Zeta/);
    const names = nav.getAllByRole('link').map((a) => a.textContent).filter((t) => /Alpha|Zeta/.test(t!));
    expect(names).toEqual(['📒 Alpha', '📒 Zeta']);

    await user.click(nav.getByRole('button', { name: /New note/ }));
    await waitFor(() => expect(location()).toMatch(/^\/o\//));
    expect(await repo.get(location()!.slice(3))).toMatchObject({ type: 'note' });

    await user.click(nav.getByRole('button', { name: /Notebook/ }));
    await waitFor(async () => expect((await repo.get(location()!.slice(3)))?.type).toBe('notebook'));
  });

  it('Ctrl+K toggles the switcher; picking navigates', async () => {
    const p = await repo.create('person', 'Zoe');
    const user = userEvent.setup();
    renderAt('/calendar');
    await user.keyboard('{Control>}k{/Control}');
    await user.type(screen.getByPlaceholderText('Search or create…'), 'zoe');
    await user.click(await screen.findByText('Zoe', { selector: '.picker-title' }));
    expect(location()).toBe(`/o/${p.id}`);
    expect(screen.queryByPlaceholderText('Search or create…')).toBeNull();

    await user.keyboard('{Control>}k{/Control}');
    expect(screen.getByPlaceholderText('Search or create…')).toBeInTheDocument();
    await user.keyboard('{Control>}k{/Control}');
    expect(screen.queryByPlaceholderText('Search or create…')).toBeNull();
  });

  it('the sidebar links to Settings', async () => {
    const user = userEvent.setup();
    renderAt('/calendar');
    await user.click(within(screen.getByRole('navigation')).getByRole('link', { name: /⚙️ Settings/ }));
    expect(location()).toBe('/settings');
    expect(await screen.findByRole('heading', { name: '⚙️ Settings' })).toBeInTheDocument();
  });

  it('the search button opens the switcher', async () => {
    const user = userEvent.setup();
    renderAt('/calendar');
    await user.click(screen.getByRole('button', { name: /Search/ }));
    expect(screen.getByPlaceholderText('Search or create…')).toBeInTheDocument();
  });

  it('unknown routes go to today', async () => {
    renderAt('/nope/nothing');
    await waitFor(() => expect(location()).toBe(`/o/daily-${todayISO()}`));
  });
});
