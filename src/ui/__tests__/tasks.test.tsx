// @vitest-environment jsdom
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { repo } from '../../app';
import { TAG_COLORS } from '../../core/types';
import { renderAt, resetDb } from './helpers';

beforeEach(resetDb);
const location = () => screen.getByTestId('location').textContent;
const statusOf = async (id: string) => (await repo.get(id))?.props.status;
const column = (name: string) => within(screen.getByRole('region', { name }));

/** A DataTransfer stand-in: jsdom has none. */
function dataTransfer() {
  const data = new Map<string, string>();
  return {
    setData: (k: string, v: string) => void data.set(k, v),
    getData: (k: string) => data.get(k) ?? '',
    get types() {
      return [...data.keys()];
    },
    dropEffect: 'none',
    effectAllowed: 'all',
  };
}

describe('task views', () => {
  it('List is the default; the Board tab is kept in the URL', async () => {
    await repo.create('task', 'One');
    const user = userEvent.setup();
    renderAt('/type/task');
    expect(await screen.findByRole('tab', { name: /List/ })).toHaveAttribute('aria-selected', 'true');
    await user.click(screen.getByRole('tab', { name: /Board/ }));
    expect(location()).toBe('/type/task?view=board');
    expect(screen.getByRole('tab', { name: /Board/ })).toHaveAttribute('aria-selected', 'true');
    await user.click(screen.getByRole('tab', { name: /List/ }));
    expect(location()).toBe('/type/task');
  });

  it('the list has a coloured group per status, including empty ones', async () => {
    await repo.create('task', 'Paused', { props: { status: 'hold' } });
    renderAt('/type/task');
    await screen.findByText('Paused');
    const badges = [...document.querySelectorAll('h3 .status-badge')] as HTMLElement[];
    expect(badges.map((b) => b.textContent)).toEqual(['To do', 'Next up', 'In progress', 'On hold', 'Done']);
    expect(badges[3].style.getPropertyValue('--status-color')).toBe(TAG_COLORS.purple);
  });

  it('the board has a column per status with counts; cards show their task', async () => {
    await repo.create('task', 'Write spec', { props: { status: 'next' } });
    await repo.create('task', 'Ship', { props: { status: 'doing' } });
    await repo.create('task', 'Ship 2', { props: { status: 'doing' } });
    renderAt('/type/task?view=board');
    await screen.findByText('Write spec');
    expect(screen.getAllByRole('region').map((r) => r.getAttribute('aria-label'))).toEqual(['To do', 'Next up', 'In progress', 'On hold', 'Done']);
    expect(column('In progress').getByText('2')).toBeInTheDocument();
    expect(column('Next up').getByText('Write spec')).toBeInTheDocument();
    expect(column('To do').getByText('Drop tasks here')).toBeInTheDocument();
    expect(document.querySelector('.page')).toHaveClass('wide');
  });

  it("a card's status menu moves it to another column", async () => {
    const t = await repo.create('task', 'Write spec');
    const user = userEvent.setup();
    renderAt('/type/task?view=board');
    await user.selectOptions(await screen.findByRole('combobox', { name: 'Status of Write spec' }), 'On hold');
    await waitFor(async () => expect(await statusOf(t.id)).toBe('hold'));
    expect(await column('On hold').findByText('Write spec')).toBeInTheDocument();
  });

  it('dragging a card onto another column changes its status', async () => {
    const t = await repo.create('task', 'Drag me');
    renderAt('/type/task?view=board');
    const card = (await screen.findByText('Drag me')).closest('article')!;
    const target = screen.getByRole('region', { name: 'In progress' });
    const dt = dataTransfer();
    fireEvent.dragStart(card, { dataTransfer: dt });
    fireEvent.dragOver(target, { dataTransfer: dt });
    expect(target).toHaveClass('drop-target');
    fireEvent.drop(target, { dataTransfer: dt });
    await waitFor(async () => expect(await statusOf(t.id)).toBe('doing'));
    expect(target).not.toHaveClass('drop-target');
  });

  it('ignores drops of anything that is not a task card, and drops onto the same column', async () => {
    const t = await repo.create('task', 'Stay', { props: { status: 'next' } });
    renderAt('/type/task?view=board');
    await screen.findByText('Stay');
    const dt = dataTransfer();
    dt.setData('text/plain', t.id);
    fireEvent.drop(screen.getByRole('region', { name: 'Done' }), { dataTransfer: dt });
    const own = dataTransfer();
    fireEvent.dragStart(screen.getByText('Stay').closest('article')!, { dataTransfer: own });
    fireEvent.drop(screen.getByRole('region', { name: 'Next up' }), { dataTransfer: own });
    await new Promise((r) => setTimeout(r, 50));
    expect(await statusOf(t.id)).toBe('next');
    expect((await repo.get(t.id))!.updated).toBe(t.updated); // nothing was written
  });

  it('tasks with an unknown status get an "Other" column that is not a drop target', async () => {
    const t = await repo.create('task', 'From another tool', { props: { status: 'waiting' } });
    renderAt('/type/task?view=board');
    const other = within(await screen.findByRole('region', { name: 'Other' }));
    expect(other.getByText('From another tool')).toBeInTheDocument();
    expect(other.getByRole('combobox', { name: 'Status of From another tool' })).toHaveValue('waiting');
    const dt = dataTransfer();
    const card = await repo.create('task', 'Mover');
    await screen.findByText('Mover');
    fireEvent.dragStart(screen.getByText('Mover').closest('article')!, { dataTransfer: dt });
    fireEvent.drop(screen.getByRole('region', { name: 'Other' }), { dataTransfer: dt });
    await new Promise((r) => setTimeout(r, 50));
    expect(await statusOf(card.id)).toBe('todo');
    expect(await statusOf(t.id)).toBe('waiting');
  });

  it("the list's checkbox still marks a task done and back to to-do", async () => {
    const t = await repo.create('task', 'Tick', { props: { status: 'hold' } });
    const user = userEvent.setup();
    renderAt('/type/task');
    await user.click(await screen.findByRole('checkbox', { name: 'Done: Tick' }));
    await waitFor(async () => expect(await statusOf(t.id)).toBe('done'));
    await waitFor(() => expect(screen.getByRole('checkbox', { name: 'Done: Tick' })).toBeChecked());
    await user.click(screen.getByRole('checkbox', { name: 'Done: Tick' }));
    await waitFor(async () => expect(await statusOf(t.id)).toBe('todo'));
  });
});

describe('task status field', () => {
  it('shows labels and the colour of the current state', async () => {
    const t = await repo.create('task', 't', { props: { status: 'next' } });
    const user = userEvent.setup();
    renderAt(`/o/${t.id}`);
    const select = await screen.findByRole('combobox', { name: 'Status' });
    expect([...select.querySelectorAll('option')].map((o) => o.textContent)).toEqual(['To do', 'Next up', 'In progress', 'On hold', 'Done']);
    expect((select.parentElement!.querySelector('.status-dot') as HTMLElement).style.background).toBe('rgb(202, 138, 4)');
    await user.selectOptions(select, 'In progress');
    await waitFor(async () => expect(await statusOf(t.id)).toBe('doing'));
  });

  it('a task without a status (e.g. from an older file) shows To do, in red; there is no empty choice', async () => {
    const t = await repo.create('task', 't', { props: { status: null } });
    renderAt(`/o/${t.id}`);
    const select = await screen.findByRole('combobox', { name: 'Status' });
    expect(select).toHaveValue('todo');
    expect((select.parentElement!.querySelector('.status-dot') as HTMLElement).style.background).toBe('rgb(220, 38, 38)');
    expect([...select.querySelectorAll('option')].some((o) => o.value === '')).toBe(false);
  });

  it('other select fields keep their empty choice', async () => {
    const t = await repo.create('task', 't');
    renderAt(`/o/${t.id}`);
    expect((await screen.findByRole('combobox', { name: 'Priority' })).querySelector('option')?.textContent).toBe('—');
  });

  it('keeps an unknown status from a file visible and selected', async () => {
    const t = await repo.create('task', 't', { props: { status: 'waiting' } });
    renderAt(`/o/${t.id}`);
    expect(await screen.findByRole('combobox', { name: 'Status' })).toHaveValue('waiting');
  });
});

describe('tag filter on the task views', () => {
  async function seed() {
    const work = await repo.ensureTag('work');
    const urgent = await repo.ensureTag('urgent');
    await repo.ensureTag('unused'); // on no task: not offered
    await repo.create('task', 'Report', { props: { tags: [work.id, urgent.id] } });
    await repo.create('task', 'Email', { props: { tags: [work.id], status: 'next' } });
    await repo.create('task', 'Groceries');
    return { work, urgent };
  }
  const filterBar = () => within(screen.getByRole('group', { name: 'Filter by tag' }));
  const visibleTasks = () => [...document.querySelectorAll('.obj-list .chip a, .kanban-card .chip a')].map((a) => a.textContent?.replace(/^✅/, ''));

  it('offers the tags used by tasks, alphabetically, and is hidden when no task has tags', async () => {
    await seed();
    renderAt('/type/task');
    await screen.findByText('Report');
    await screen.findByRole('group', { name: 'Filter by tag' }); // tag names load after the tasks
    expect(filterBar().getAllByRole('button').map((b) => b.textContent)).toEqual(['#urgent', '#work']);
    await resetDb();
    await repo.create('task', 'Untagged');
    await screen.findByText('Untagged');
    expect(screen.queryByRole('group', { name: 'Filter by tag' })).toBeNull();
  });

  it('selected tags narrow the list (a task needs all of them); Clear shows everything again', async () => {
    const { work, urgent } = await seed();
    const user = userEvent.setup();
    renderAt('/type/task');
    await screen.findByText('Report');
    await screen.findByRole('group', { name: 'Filter by tag' });
    await user.click(filterBar().getByRole('button', { name: '#work' }));
    expect(location()).toBe(`/type/task?tags=${work.id}`);
    await waitFor(() => expect(visibleTasks().sort()).toEqual(['Email', 'Report']));
    expect(filterBar().getByText('2 of 3 tasks')).toBeInTheDocument();
    expect(filterBar().getByRole('button', { name: '#work' })).toHaveAttribute('aria-pressed', 'true');

    await user.click(filterBar().getByRole('button', { name: '#urgent' }));
    await waitFor(() => expect(visibleTasks()).toEqual(['Report']));
    expect(location()).toBe(`/type/task?tags=${work.id}%2C${urgent.id}`);

    await user.click(filterBar().getByRole('button', { name: 'Clear' }));
    await waitFor(() => expect(visibleTasks().sort()).toEqual(['Email', 'Groceries', 'Report']));
    expect(location()).toBe('/type/task');
  });

  it('switching between List and Board keeps the filter; the board shows only matching cards', async () => {
    const { urgent } = await seed();
    const user = userEvent.setup();
    renderAt(`/type/task?tags=${urgent.id}`);
    await waitFor(() => expect(visibleTasks()).toEqual(['Report']));
    await user.click(screen.getByRole('tab', { name: /Board/ }));
    expect(location()).toBe(`/type/task?view=board&tags=${urgent.id}`);
    await waitFor(() => expect(visibleTasks()).toEqual(['Report']));
    expect(column('Next up').queryByText('Email')).toBeNull();
    expect(column('To do').getByText('1')).toBeInTheDocument(); // counts are filtered too
    await user.click(screen.getByRole('tab', { name: /List/ }));
    expect(location()).toBe(`/type/task?tags=${urgent.id}`);
  });

  it('a filter link with a tag that no longer exists does not break the view', async () => {
    await seed();
    renderAt('/type/task?tags=GONE');
    await screen.findByRole('group', { name: 'Filter by tag' });
    expect(visibleTasks()).toEqual([]);
    expect(await screen.findByText('0 of 3 tasks')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Clear' })).toBeInTheDocument();
  });

  it('keeps Clear reachable when the selected tag is on no task and no task has tags', async () => {
    await repo.create('task', 'Untagged');
    const user = userEvent.setup();
    renderAt('/type/task?tags=GONE');
    await user.click(await within(await screen.findByRole('group', { name: 'Filter by tag' })).findByRole('button', { name: 'Clear' }));
    expect(location()).toBe('/type/task');
    expect(await screen.findByText('Untagged')).toBeInTheDocument();
  });
});
