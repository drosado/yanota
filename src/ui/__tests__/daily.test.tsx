// @vitest-environment jsdom
import { act, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Editor as TEditor } from '@tiptap/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { db, repo } from '../../app';
import { renderAt, resetDb } from './helpers';

beforeEach(resetDb);
afterEach(() => vi.restoreAllMocks());

const ID = 'daily-2026-03-01';
const location = () => screen.getByTestId('location').textContent;
async function editor(): Promise<TEditor> {
  return waitFor(() => {
    const el = document.querySelector('.tiptap') as (HTMLElement & { editor?: TEditor }) | null;
    if (!el?.editor) throw new Error('editor not ready');
    return el.editor;
  });
}

describe('daily notes are created on first edit', () => {
  it('typing in a day that has no note creates it', async () => {
    renderAt(`/o/${ID}`);
    const ed = await editor();
    expect(await db.objects.count()).toBe(0);
    act(() => {
      ed.commands.setContent('Morning thoughts', { contentType: 'markdown', emitUpdate: true });
    });
    await waitFor(async () => expect((await repo.get(ID))?.body).toBe('Morning thoughts'), { timeout: 2000 });
    expect(await screen.findByRole('button', { name: 'Delete' })).toBeInTheDocument();
  });

  it('adding a tag to a day that has no note creates it', async () => {
    const work = await repo.ensureTag('work');
    const user = userEvent.setup();
    renderAt(`/o/${ID}`);
    await user.type(await screen.findByRole('textbox', { name: 'Add tag' }), 'work');
    await screen.findByRole('option', { name: '#work' });
    await user.keyboard('{Enter}');
    await waitFor(async () => expect((await repo.get(ID))?.props.tags).toEqual([work.id]));
  });

  it('renaming a day that has no note creates it', async () => {
    const user = userEvent.setup();
    renderAt(`/o/${ID}`);
    const title = await screen.findByDisplayValue('Sunday, 1 March 2026');
    await user.clear(title);
    await user.type(title, 'Launch day');
    await user.tab();
    await waitFor(async () => expect((await repo.get(ID))?.title).toBe('Launch day'));
  });

  it('selection → Task on a day that has no note creates both, linked', async () => {
    const user = userEvent.setup();
    renderAt(`/o/${ID}`);
    const ed = await editor();
    act(() => {
      ed.commands.setContent('Call the bank', { contentType: 'markdown', emitUpdate: false });
      ed.commands.focus();
      ed.commands.setTextSelection({ from: 1, to: 14 });
    });
    await user.click(await screen.findByRole('button', { name: /Task/ }));
    const task = await waitFor(async () => {
      const t = await db.objects.where('type').equals('task').first();
      expect(t).toBeDefined();
      return t!;
    });
    expect(task.links).toContain(ID);
    await waitFor(async () => expect((await repo.get(ID))?.body).toBe(`[Call the bank](yanota:${task.id})`), { timeout: 2000 });
  });
});

describe('empty daily notes are cleaned up', () => {
  it('leaving a day whose note is empty deletes it', async () => {
    await repo.daily('2026-03-01');
    const other = await repo.create('note', 'other');
    const user = userEvent.setup();
    renderAt(`/o/${ID}`);
    await screen.findByDisplayValue('Sunday, 1 March 2026');
    await user.keyboard('{Control>}k{/Control}');
    await user.type(screen.getByPlaceholderText('Search or create…'), 'other{Enter}');
    await waitFor(() => expect(location()).toBe(`/o/${other.id}`));
    await waitFor(async () => expect(await db.objects.get(ID)).toBeUndefined());
  });

  it('leaving a day whose note has content keeps it', async () => {
    await repo.update(ID, { body: 'keep me' });
    const user = userEvent.setup();
    renderAt(`/o/${ID}`);
    await user.click(await screen.findByText('›'));
    await waitFor(() => expect(location()).toBe('/o/daily-2026-03-02'));
    await new Promise((r) => setTimeout(r, 100));
    expect((await repo.get(ID))?.body).toBe('keep me');
    expect(await db.objects.get('daily-2026-03-02')).toBeUndefined(); // just visited, never created
  });
});

describe('deleting a daily note', () => {
  it('stays deleted when it is deleted while an edit is waiting to be saved (the pending save is cancelled)', async () => {
    await repo.update(ID, { body: 'old text' });
    await db.objects.update(ID, { remoteRev: 'r1', dirty: 0 }); // synced: deletion leaves a tombstone
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    const user = userEvent.setup();
    renderAt(`/o/${ID}`);
    const ed = await editor();
    const title = await screen.findByDisplayValue('Sunday, 1 March 2026');
    await user.type(title, '!'); // title save still pending (debounced)
    act(() => {
      ed.commands.setContent('new text', { contentType: 'markdown', emitUpdate: true }); // body save pending
    });
    await user.click(screen.getByRole('button', { name: 'Delete' }));
    await new Promise((r) => setTimeout(r, 800)); // past both debounce delays
    expect(await repo.get(ID)).toBeUndefined();
    expect(await db.objects.get(ID)).toMatchObject({ deleted: 1 });
  });

  it('cancelling the confirmation keeps the pending edit', async () => {
    await repo.update(ID, { body: 'old text' });
    vi.spyOn(window, 'confirm').mockReturnValue(false);
    const user = userEvent.setup();
    renderAt(`/o/${ID}`);
    const ed = await editor();
    act(() => {
      ed.commands.setContent('kept text', { contentType: 'markdown', emitUpdate: true });
    });
    await user.click(await screen.findByRole('button', { name: 'Delete' }));
    await waitFor(async () => expect((await repo.get(ID))?.body).toBe('kept text'), { timeout: 2000 });
  });
});
