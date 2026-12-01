// @vitest-environment jsdom
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { db, repo } from '../../app';
import { ObjectPicker } from '../ObjectPicker';
import { resetDb } from './helpers';

beforeEach(resetDb);

const items = () => screen.getAllByRole('listitem').map((li) => li.textContent);

async function seed() {
  await repo.create('person', 'Anna Smith');
  await repo.create('task', 'Ask Anna about budget');
  await repo.create('note', 'Banana bread');
}

describe('ObjectPicker', () => {
  it('shows a hint when empty', async () => {
    render(<ObjectPicker onPick={vi.fn()} onClose={vi.fn()} />);
    expect(await screen.findByText('Type to search or create')).toBeInTheDocument();
  });

  it('filters by title, prefix matches first, then offers to create', async () => {
    await seed();
    const user = userEvent.setup();
    render(<ObjectPicker onPick={vi.fn()} onClose={vi.fn()} />);
    await user.type(screen.getByRole('textbox'), 'anna');
    await waitFor(() => expect(items()[0]).toContain('Anna Smith'));
    expect(items()[1]).toContain('Ask Anna about budget');
    expect(items().join()).not.toContain('Banana bread');
    expect(items()[2]).toContain('Create note “anna”');
  });

  it('opens the active result with Enter, moving with the arrow keys', async () => {
    await seed();
    const onPick = vi.fn();
    const user = userEvent.setup();
    render(<ObjectPicker onPick={onPick} onClose={vi.fn()} />);
    await user.type(screen.getByRole('textbox'), 'anna');
    await waitFor(() => expect(items()[0]).toContain('Anna Smith'));
    await user.keyboard('{ArrowDown}{ArrowDown}{ArrowUp}{Enter}');
    expect(onPick).toHaveBeenCalledWith(expect.objectContaining({ title: 'Ask Anna about budget' }));
  });

  it('creates an object of the chosen type', async () => {
    const onPick = vi.fn();
    const user = userEvent.setup();
    render(<ObjectPicker onPick={onPick} onClose={vi.fn()} />);
    await user.type(screen.getByRole('textbox'), '  Bob  ');
    await user.click(screen.getByText('Create person “Bob”'));
    await waitFor(() => expect(onPick).toHaveBeenCalled());
    expect(onPick.mock.calls[0][0]).toMatchObject({ type: 'person', title: 'Bob' });
    expect(await db.objects.get(onPick.mock.calls[0][0].id)).toBeDefined();
  });

  it('never offers to create daily notes', async () => {
    const user = userEvent.setup();
    render(<ObjectPicker onPick={vi.fn()} onClose={vi.fn()} />);
    await user.type(screen.getByRole('textbox'), 'x');
    expect(screen.queryByText(/Create daily/)).toBeNull();
    expect(screen.getAllByText(/^Create /)).toHaveLength(7);
  });

  it('restricts results and create options to the given types', async () => {
    await seed();
    const user = userEvent.setup();
    render(<ObjectPicker types={['person']} onPick={vi.fn()} onClose={vi.fn()} />);
    await user.type(screen.getByRole('textbox'), 'a');
    await waitFor(() => expect(items()[0]).toContain('Anna Smith'));
    expect(items().join()).not.toContain('budget');
    expect(screen.getAllByText(/^Create /).map((e) => e.textContent)).toEqual(['Create person “a”']);
  });

  it('uses the initial query and closes on Escape or backdrop click, not on panel click', async () => {
    const onClose = vi.fn();
    const user = userEvent.setup();
    const { container } = render(<ObjectPicker initialQuery="hello" onPick={vi.fn()} onClose={onClose} />);
    expect(screen.getByRole('textbox')).toHaveValue('hello');
    await user.click(screen.getByRole('list'));
    expect(onClose).not.toHaveBeenCalled();
    await user.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalledTimes(1);
    await user.pointer({ keys: '[MouseLeft>]', target: container.querySelector('.modal-backdrop')! });
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it('hides deleted objects', async () => {
    const a = await repo.create('note', 'gone');
    await db.objects.update(a.id, { remoteRev: 'r' });
    await repo.remove(a.id);
    const user = userEvent.setup();
    render(<ObjectPicker onPick={vi.fn()} onClose={vi.fn()} />);
    await user.type(screen.getByRole('textbox'), 'gone');
    expect(items().join()).not.toMatch(/^gone/);
    expect(screen.queryByText('gone')).toBeNull();
  });
});
