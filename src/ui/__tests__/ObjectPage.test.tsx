// @vitest-environment jsdom
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Editor as TEditor } from '@tiptap/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { db, repo } from '../../app';
import { todayISO } from '../../core/repo';
import { renderAt, resetDb } from './helpers';

beforeEach(resetDb);
afterEach(() => vi.restoreAllMocks());

const location = () => screen.getByTestId('location').textContent;
async function editor(): Promise<TEditor> {
  return waitFor(() => {
    const el = document.querySelector('.tiptap') as (HTMLElement & { editor?: TEditor }) | null;
    if (!el?.editor) throw new Error('editor not ready');
    return el.editor;
  });
}

describe('object page', () => {
  it('says so when the object does not exist', async () => {
    renderAt('/o/NOPE');
    expect(await screen.findByText(/doesn’t exist/)).toBeInTheDocument();
  });

  it('opening a day shows its daily note without creating it', async () => {
    renderAt('/o/daily-2026-03-01');
    expect(await screen.findByDisplayValue('Sunday, 1 March 2026')).toBeInTheDocument();
    expect(screen.getByText(/Daily note/, { selector: '.type-badge' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Delete' })).toBeNull(); // nothing to delete yet
    await new Promise((r) => setTimeout(r, 100));
    expect(await db.objects.count()).toBe(0);
  });

  it('/ redirects to today’s daily note', async () => {
    renderAt('/');
    await waitFor(() => expect(location()).toBe(`/o/daily-${todayISO()}`));
  });

  it('daily notes navigate to previous/next day and today', async () => {
    const user = userEvent.setup();
    renderAt('/o/daily-2026-03-01');
    await user.click(await screen.findByText('‹'));
    expect(location()).toBe('/o/daily-2026-02-28');
    await user.click(await screen.findByText('›'));
    await user.click(await screen.findByText('›'));
    expect(location()).toBe('/o/daily-2026-03-02');
    await user.click(await screen.findByRole('link', { name: 'Today' }));
    expect(location()).toBe(`/o/daily-${todayISO()}`);
  });

  it('renames with a debounce', async () => {
    const n = await repo.create('note', 'Old');
    const user = userEvent.setup();
    renderAt(`/o/${n.id}`);
    const title = await screen.findByDisplayValue('Old');
    await user.clear(title);
    await user.type(title, 'New title');
    await waitFor(async () => expect((await repo.get(n.id))!.title).toBe('New title'), { timeout: 2000 });
  });

  it('saves the title immediately when leaving the field (regression: a pending save was lost on reload)', async () => {
    const n = await repo.create('note', '');
    const update = vi.spyOn(repo, 'update');
    const user = userEvent.setup();
    renderAt(`/o/${n.id}`);
    const title = await screen.findByPlaceholderText('Untitled');
    await user.type(title, 'Budget review');
    expect(update).not.toHaveBeenCalledWith(n.id, { title: 'Budget review' }); // still debouncing
    await user.tab();
    expect(update).toHaveBeenCalledWith(n.id, { title: 'Budget review' }); // synchronously on blur
    expect(update.mock.calls.filter(([, p]) => 'title' in p)).toHaveLength(1); // and only once
  });

  it('saves a pending title when the page is left', async () => {
    const n = await repo.create('note', '');
    const other = await repo.create('note', 'other');
    const user = userEvent.setup();
    renderAt(`/o/${n.id}`);
    await user.type(await screen.findByPlaceholderText('Untitled'), 'Typed then left');
    await user.keyboard('{Control>}k{/Control}'); // the switcher input takes focus: blur → save
    await user.type(screen.getByPlaceholderText('Search or create…'), 'other{Enter}');
    await waitFor(() => expect(location()).toBe(`/o/${other.id}`));
    await waitFor(async () => expect((await repo.get(n.id))!.title).toBe('Typed then left'));
  });

  it('delete asks for confirmation', async () => {
    const n = await repo.create('note', 'Doomed');
    const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
    const user = userEvent.setup();
    renderAt(`/o/${n.id}`);
    await user.click(await screen.findByRole('button', { name: 'Delete' }));
    expect(await repo.get(n.id)).toBeDefined();
    await user.click(screen.getByRole('button', { name: 'Delete' }));
    expect(confirm).toHaveBeenLastCalledWith('Delete note “Doomed”?');
    await waitFor(async () => expect(await repo.get(n.id)).toBeUndefined());
  });

  it('links to the focused graph and the type list', async () => {
    const n = await repo.create('person', 'P');
    renderAt(`/o/${n.id}`);
    const head = within((await screen.findByText(/Person/, { selector: '.type-badge' })).parentElement!);
    expect(head.getByRole('link', { name: /Graph/ })).toHaveAttribute('href', `/graph?focus=${n.id}`);
    expect(head.getByRole('link', { name: /Person/ })).toHaveAttribute('href', '/type/person');
  });

  it('lists backlinks grouped by type, with the linking line as context', async () => {
    const anna = await repo.create('person', 'Anna');
    await repo.create('note', 'Kickoff', { body: `# Title\n- talked to **[Anna](yanota:${anna.id})** about it\nunrelated` });
    await repo.create('task', 'Pay', { props: { assignee: anna.id } });
    renderAt(`/o/${anna.id}`);
    const section = (await screen.findByText('Linked from (2)')).closest('section')!;
    expect(within(section).getByText('Notes')).toBeInTheDocument();
    expect(within(section).getByText('Tasks')).toBeInTheDocument();
    expect(within(section).getByText('talked to Anna about it')).toBeInTheDocument();
  });

  it('notebooks list their notes and create new ones inside', async () => {
    const nb = await repo.create('notebook', 'Work');
    await repo.create('note', 'In it', { props: { notebook: nb.id } });
    await repo.create('note', 'Mentions it', { body: `[Work](yanota:${nb.id})` });
    const user = userEvent.setup();
    renderAt(`/o/${nb.id}`);
    const section = (await screen.findByText('Notes in this notebook')).closest('section')!;
    expect(await within(section).findByText('In it')).toBeInTheDocument();
    expect(within(section).queryByText('Mentions it')).toBeNull();
    await user.click(within(section).getByRole('button', { name: /New note/ }));
    await waitFor(() => expect(location()).not.toBe(`/o/${nb.id}`));
    const created = await repo.get(location()!.slice(3));
    expect(created).toMatchObject({ type: 'note', props: { notebook: nb.id } });
  });
});

describe('editor', () => {
  it('loads Markdown, and saves edits back as Markdown (debounced)', async () => {
    const n = await repo.create('note', 'n', { body: '# Hello\n\n- **one**\n- two' });
    renderAt(`/o/${n.id}`);
    const ed = await editor();
    expect(document.querySelector('.tiptap h1')).toHaveTextContent('Hello');
    expect(document.querySelectorAll('.tiptap li')).toHaveLength(2);
    act(() => {
      ed.commands.setContent('Changed *text*', { contentType: 'markdown', emitUpdate: true });
    });
    await waitFor(async () => expect((await repo.get(n.id))!.body).toBe('Changed *text*'), { timeout: 2000 });
  });

  it('renders object links and navigates on click; external links need Ctrl', async () => {
    const p = await repo.create('person', 'Anna');
    const n = await repo.create('note', 'n', { body: `Ask [Anna](yanota:${p.id}) or see [docs](https://example.com)` });
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    const user = userEvent.setup();
    renderAt(`/o/${n.id}`);
    await editor();
    await user.click(screen.getByText('docs'));
    expect(open).not.toHaveBeenCalled();
    await user.keyboard('{Control>}');
    await user.click(screen.getByText('docs'));
    await user.keyboard('{/Control}');
    expect(open).toHaveBeenCalledWith('https://example.com', '_blank', 'noopener');
    await user.click(screen.getByText('Anna'));
    expect(location()).toBe(`/o/${p.id}`);
  });

  it('selection → Task creates a linked task, with a backlink to the note', async () => {
    const n = await repo.create('note', 'Weekly', { body: 'We should call the bank soon.' });
    const user = userEvent.setup();
    renderAt(`/o/${n.id}`);
    const ed = await editor();
    act(() => {
      ed.commands.focus();
      ed.commands.setTextSelection({ from: 11, to: 25 }); // "call the bank"
    });
    expect(ed.state.doc.textBetween(11, 25)).toBe('call the bank ');
    await user.click(await screen.findByRole('button', { name: /Task/ }));
    const task = await waitFor(async () => {
      const t = await db.objects.where('type').equals('task').first();
      expect(t).toBeDefined();
      return t!;
    });
    expect(task).toMatchObject({ title: 'call the bank', props: { status: 'todo' } });
    expect(task.body).toBe(`Created from [Weekly](yanota:${n.id}).\n`);
    await waitFor(async () => expect((await repo.get(n.id))!.body).toBe(`We should [call the bank](yanota:${task.id}) soon.`), { timeout: 2000 });
    expect(await screen.findByText(/Created task “call the bank”/)).toBeInTheDocument();
  });

  it('selection → object links the text selected at the click, even if the selection changes during the save (regression)', async () => {
    const n = await repo.create('note', 'n', { body: 'Call Anna about Apollo' });
    let release!: () => void;
    const create = repo.create.bind(repo);
    vi.spyOn(repo, 'create').mockImplementationOnce(async (...args) => {
      await new Promise<void>((r) => (release = r));
      return create(...args);
    });
    const user = userEvent.setup();
    renderAt(`/o/${n.id}`);
    const ed = await editor();
    act(() => {
      ed.commands.focus();
      ed.commands.setTextSelection({ from: 6, to: 10 }); // "Anna"
    });
    await user.click(await screen.findByRole('button', { name: /Person/ }));
    act(() => {
      ed.commands.setTextSelection(19); // user clicks into "Apollo" while the person is being saved
    });
    release();
    const person = await waitFor(async () => {
      const p = await db.objects.where('type').equals('person').first();
      expect(p).toBeDefined();
      return p!;
    });
    await waitFor(async () => expect((await repo.get(n.id))!.body).toBe(`Call [Anna](yanota:${person.id}) about Apollo`), { timeout: 2000 });
  });

  it('selection → Meeting in a daily note defaults to 09:00 that day', async () => {
    const d = await repo.daily('2026-05-04');
    await repo.update(d.id, { body: 'Lunch with Sam' });
    const user = userEvent.setup();
    renderAt(`/o/${d.id}`);
    const ed = await editor();
    act(() => {
      ed.commands.focus();
      ed.commands.setTextSelection({ from: 1, to: 15 });
    });
    await user.click(await screen.findByRole('button', { name: /Meeting/ }));
    await waitFor(async () =>
      expect(await db.objects.where('type').equals('meeting').first()).toMatchObject({ title: 'Lunch with Sam', props: { start: '2026-05-04T09:00' } }),
    );
  });

  it('selection → Link… links to an existing object', async () => {
    const p = await repo.create('project', 'Apollo');
    const n = await repo.create('note', 'n', { body: 'About apollo today' });
    const user = userEvent.setup();
    renderAt(`/o/${n.id}`);
    const ed = await editor();
    act(() => {
      ed.commands.focus();
      ed.commands.setTextSelection({ from: 7, to: 13 });
    });
    await user.click(await screen.findByRole('button', { name: /Link…/ }));
    expect(screen.getByPlaceholderText('Link selection to…')).toHaveValue('apollo');
    await user.click(await screen.findByText('Apollo', { selector: '.picker-title' }));
    await waitFor(async () => expect((await repo.get(n.id))!.body).toBe(`About [apollo](yanota:${p.id}) today`), { timeout: 2000 });
    expect(await db.objects.count()).toBe(2); // nothing new created
  });

  it('leaving the editor saves pending edits right away', async () => {
    const n = await repo.create('note', 'n', { body: 'v1' });
    const update = vi.spyOn(repo, 'update');
    const user = userEvent.setup();
    renderAt(`/o/${n.id}`);
    const ed = await editor();
    await user.click(document.querySelector('.tiptap')!);
    act(() => {
      ed.commands.setContent('edited', { contentType: 'markdown', emitUpdate: true });
    });
    expect(update).not.toHaveBeenCalled();
    await user.click(screen.getByDisplayValue('n')); // move to the title
    expect(update).toHaveBeenCalledWith(n.id, { body: 'edited' });
  });

  it('reloads the body when it changes elsewhere (sync) while not focused', async () => {
    const n = await repo.create('note', 'n', { body: 'v1' });
    renderAt(`/o/${n.id}`);
    await editor();
    await repo.update(n.id, { body: 'v2 from another device\n' });
    await waitFor(() => expect(document.querySelector('.tiptap')).toHaveTextContent('v2 from another device'));
  });

  it('flushes a pending save when leaving the page', async () => {
    const n = await repo.create('note', 'n', { body: 'v1' });
    const other = await repo.create('note', 'other');
    const user = userEvent.setup();
    renderAt(`/o/${n.id}`);
    const ed = await editor();
    act(() => {
      ed.commands.setContent('unsaved', { contentType: 'markdown', emitUpdate: true });
    });
    await user.keyboard('{Control>}k{/Control}');
    await user.type(screen.getByPlaceholderText('Search or create…'), 'other{Enter}');
    await waitFor(() => expect(location()).toBe(`/o/${other.id}`));
    await waitFor(async () => expect((await repo.get(n.id))!.body).toBe('unsaved'));
  });
});
