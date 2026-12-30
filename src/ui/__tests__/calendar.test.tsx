// @vitest-environment jsdom
import { fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { endOfMonth, endOfWeek, format, startOfMonth } from 'date-fns';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { repo } from '../../app';
import { todayISO } from '../../core/repo';
import { shiftDate } from '../CalendarView';
import { dataTransfer, renderAt, resetDb } from './helpers';

beforeEach(resetDb);
const day = (iso: string) => document.querySelector<HTMLElement>(`[data-date="${iso}"]`)!;
const dueOf = async (id: string) => (await repo.get(id))?.props.due;
const thisMonth = (d: number) => todayISO(new Date(new Date().getFullYear(), new Date().getMonth(), d));

describe('shiftDate', () => {
  it('moves across month, year and daylight-saving boundaries by calendar days', () => {
    expect(shiftDate('2026-12-31', 1)).toBe('2027-01-01');
    expect(shiftDate('2026-03-01', -1)).toBe('2026-02-28');
    expect(shiftDate('2026-03-28', 1)).toBe('2026-03-29');
    expect(shiftDate('2026-10-25', 7)).toBe('2026-11-01');
    expect(shiftDate('2028-02-28', 1)).toBe('2028-02-29');
  });
});

describe('calendar', () => {
  it('double-clicking a day opens its daily note', async () => {
    renderAt('/calendar');
    const today = todayISO();
    const cell = await waitFor(() => document.querySelector(`.calendar [data-date="${today}"]`)!);
    fireEvent.doubleClick(cell);
    expect(screen.getByTestId('location')).toHaveTextContent(`/o/daily-${today}`);
  });

  it('points to the Google Calendar settings', async () => {
    renderAt('/calendar');
    expect(await screen.findByText(/Meetings can also be copied to Google Calendar/)).toBeInTheDocument();
  });
});

describe('calendar: changing a task’s due date', () => {
  it('dropping a task on another day sets its due date', async () => {
    const t = await repo.create('task', 'Pay rent', { props: { due: thisMonth(10) } });
    renderAt('/calendar');
    const item = await screen.findByRole('link', { name: /Pay rent/ });
    const dt = dataTransfer();
    fireEvent.dragStart(item, { dataTransfer: dt });
    expect(fireEvent.dragOver(day(thisMonth(20)), { dataTransfer: dt })).toBe(false); // accepted
    expect(day(thisMonth(20))).toHaveClass('drop-target');
    fireEvent.drop(day(thisMonth(20)), { dataTransfer: dt });
    await waitFor(async () => expect(await dueOf(t.id)).toBe(thisMonth(20)));
    expect(day(thisMonth(20))).not.toHaveClass('drop-target');
    await waitFor(() => expect(day(thisMonth(20))).toHaveTextContent('Pay rent'));
  });

  it('dropping on the same day writes nothing; meetings and other drags are not accepted', async () => {
    await repo.create('task', 'Stay', { props: { due: thisMonth(10) } });
    await repo.create('meeting', 'Standup', { props: { start: `${thisMonth(12)}T09:00` } });
    renderAt('/calendar');
    const update = vi.spyOn(repo, 'update');
    const dt = dataTransfer();
    fireEvent.dragStart(await screen.findByRole('link', { name: /Stay/ }), { dataTransfer: dt });
    fireEvent.drop(day(thisMonth(10)), { dataTransfer: dt });
    const meeting = dataTransfer();
    fireEvent.dragStart(screen.getByRole('link', { name: /Standup/ }), { dataTransfer: meeting });
    expect(fireEvent.dragOver(day(thisMonth(20)), { dataTransfer: meeting })).toBe(true); // not accepted
    fireEvent.drop(day(thisMonth(20)), { dataTransfer: meeting });
    expect(update).not.toHaveBeenCalled();
    update.mockRestore();
  });

  it('Shift + arrow keys move a task by a day or a week and keep it focused', async () => {
    const t = await repo.create('task', 'Review', { props: { due: thisMonth(10) } });
    const user = userEvent.setup();
    renderAt('/calendar');
    (await screen.findByRole('link', { name: /Review/ })).focus();
    await user.keyboard('{ArrowRight}'); // no Shift: nothing
    expect(await dueOf(t.id)).toBe(thisMonth(10));
    await user.keyboard('{Shift>}{ArrowRight}{/Shift}');
    await waitFor(async () => expect(await dueOf(t.id)).toBe(thisMonth(11)));
    await waitFor(() => expect(document.activeElement).toBe(day(thisMonth(11)).querySelector('[data-task-id]')));
    await user.keyboard('{Shift>}{ArrowDown}{/Shift}');
    await waitFor(async () => expect(await dueOf(t.id)).toBe(thisMonth(18)));
    await waitFor(() => expect(document.activeElement).toBe(day(thisMonth(18)).querySelector('[data-task-id]')));
    await user.keyboard('{Shift>}{ArrowLeft}{/Shift}');
    await waitFor(() => expect(document.activeElement).toBe(day(thisMonth(17)).querySelector('[data-task-id]')));
    await user.keyboard('{Shift>}{ArrowUp}{/Shift}');
    await waitFor(async () => expect(await dueOf(t.id)).toBe(thisMonth(10)));
    await waitFor(() => expect(document.activeElement).toHaveTextContent('Review'));
  });

  it('Shift + arrow presses that arrive before the re-render all count', async () => {
    const t = await repo.create('task', 'Rapid', { props: { due: thisMonth(10) } });
    renderAt('/calendar');
    const item = await screen.findByRole('link', { name: /Rapid/ });
    fireEvent.keyDown(item, { key: 'ArrowRight', shiftKey: true });
    fireEvent.keyDown(item, { key: 'ArrowRight', shiftKey: true });
    await waitFor(async () => expect(await dueOf(t.id)).toBe(thisMonth(12)));
  });

  it('moving past the visible weeks shows the next month, with the task still focused', async () => {
    const last = todayISO(endOfWeek(endOfMonth(new Date()), { weekStartsOn: 1 }));
    const t = await repo.create('task', 'Later', { props: { due: last } });
    const user = userEvent.setup();
    renderAt('/calendar');
    (await screen.findByRole('link', { name: /Later/ })).focus();
    await user.keyboard('{Shift>}{ArrowDown}{/Shift}');
    await waitFor(async () => expect(await dueOf(t.id)).toBe(shiftDate(last, 7)));
    const next = startOfMonth(new Date(`${shiftDate(last, 7)}T12:00:00`));
    expect(await screen.findByRole('heading', { name: new RegExp(format(next, 'MMMM yyyy')) })).toBeInTheDocument();
    await waitFor(() => expect(document.activeElement).toHaveTextContent('Later'));
  });
});
