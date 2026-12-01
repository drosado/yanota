// @vitest-environment jsdom
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { db, repo } from '../../app';
import { renderAt, resetDb } from './helpers';

beforeEach(resetDb);
afterEach(() => vi.restoreAllMocks());

const tagsOf = async (id: string) => ((await repo.get(id))!.props.tags ?? []) as string[];
const tagCount = () => db.objects.where('type').equals('tag').count();
const tagsField = () => within(screen.getByText('Tags', { selector: 'label' }).parentElement!);
const input = () => screen.getByRole('textbox', { name: 'Add tag' });

describe('tags field', () => {
  it('is on every kind of object, including daily notes', async () => {
    renderAt('/o/daily-2026-03-01');
    expect(await screen.findByText('Tags', { selector: 'label' })).toBeInTheDocument();
    expect(input()).toHaveAttribute('placeholder', 'Add a tag…');
  });

  it('typing a new name + Enter creates the tag and adds it', async () => {
    const n = await repo.create('note', 'n');
    const user = userEvent.setup();
    renderAt(`/o/${n.id}`);
    await user.type(await screen.findByRole('textbox', { name: 'Add tag' }), '#Deep  work');
    expect(screen.getByRole('option', { name: 'Create tag “#Deep work”' })).toBeInTheDocument();
    await user.keyboard('{Enter}');
    const tag = await waitFor(async () => {
      const t = await repo.findTag('deep work');
      expect(t).toBeDefined();
      return t!;
    });
    expect(tag.title).toBe('Deep work');
    await waitFor(async () => expect(await tagsOf(n.id)).toEqual([tag.id]));
    expect(await tagsField().findByRole('link', { name: '#Deep work' })).toHaveAttribute('href', `/o/${tag.id}`);
    expect(input()).toHaveValue('');
    expect(input()).toHaveAttribute('placeholder', 'Add tag…');
  });

  it('an existing name (any case, with #) is reused, never duplicated', async () => {
    const work = await repo.ensureTag('work');
    const n = await repo.create('note', 'n');
    const user = userEvent.setup();
    renderAt(`/o/${n.id}`);
    await user.type(await screen.findByRole('textbox', { name: 'Add tag' }), '#WORK');
    // Suggestions come from a tag query that resolves after render: wait for it before checking
    // that no "Create tag" option is offered for the existing name.
    await screen.findByRole('option', { name: '#work' });
    expect(screen.queryByText(/Create tag/)).toBeNull();
    await user.keyboard('{Enter}');
    await waitFor(async () => expect(await tagsOf(n.id)).toEqual([work.id]));
    expect(await tagCount()).toBe(1);
  });

  it('suggests matching tags (prefix first), hides ones already added; arrows + Enter or click pick', async () => {
    const [work, homework] = [await repo.ensureTag('work'), await repo.ensureTag('homework')];
    await repo.ensureTag('ideas');
    const n = await repo.create('note', 'n');
    const user = userEvent.setup();
    renderAt(`/o/${n.id}`);
    await user.type(await screen.findByRole('textbox', { name: 'Add tag' }), 'wor');
    await waitFor(() => expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual(['#work', '#homework', 'Create tag “#wor”']));
    await user.keyboard('{ArrowDown}{Enter}');
    await waitFor(async () => expect(await tagsOf(n.id)).toEqual([homework.id]));

    await user.type(input(), 'wor');
    await waitFor(() => expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual(['#work', 'Create tag “#wor”']));
    await user.click(screen.getByRole('option', { name: '#work' }));
    await waitFor(async () => expect(await tagsOf(n.id)).toEqual([homework.id, work.id]));
  });

  it('focusing shows all tags; × removes one; Backspace on empty removes the last', async () => {
    const [a, b, c] = [await repo.ensureTag('a'), await repo.ensureTag('b'), await repo.ensureTag('c')];
    const n = await repo.create('note', 'n', { props: { tags: [a.id, b.id, c.id] } });
    await repo.ensureTag('unused');
    const user = userEvent.setup();
    renderAt(`/o/${n.id}`);
    await user.click(await screen.findByRole('textbox', { name: 'Add tag' }));
    await waitFor(() => expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual(['#unused']));
    await user.click(tagsField().getByTitle('Remove tag b'));
    await waitFor(async () => expect(await tagsOf(n.id)).toEqual([a.id, c.id]));
    await user.click(input());
    await user.keyboard('{Backspace}');
    await waitFor(async () => expect(await tagsOf(n.id)).toEqual([a.id]));
    expect(await tagCount()).toBe(4); // removing a tag from an object doesn't delete the tag
  });

  it('Escape clears the input; blur closes suggestions', async () => {
    await repo.ensureTag('work');
    const n = await repo.create('note', 'n');
    const user = userEvent.setup();
    renderAt(`/o/${n.id}`);
    await user.type(await screen.findByRole('textbox', { name: 'Add tag' }), 'wo');
    expect(screen.getByRole('listbox')).toBeInTheDocument();
    await user.keyboard('{Escape}');
    expect(input()).toHaveValue('');
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(await tagsOf(n.id)).toEqual([]);
  });

  it('shows tags that no longer exist as removable, struck-through pills', async () => {
    const n = await repo.create('note', 'n', { props: { tags: ['GONE'] } });
    const user = userEvent.setup();
    renderAt(`/o/${n.id}`);
    expect(await screen.findByText('#GONE')).toHaveClass('missing');
    await user.click(screen.getByTitle('Remove tag GONE'));
    await waitFor(async () => expect(await tagsOf(n.id)).toEqual([]));
  });
});

describe('tag page', () => {
  it('lists tagged objects grouped by type; plain links stay in "Linked from"', async () => {
    const tag = await repo.ensureTag('work');
    await repo.create('note', 'Tagged note', { props: { tags: [tag.id] } });
    await repo.create('meeting', 'Tagged meeting', { props: { tags: [tag.id] } });
    await repo.create('note', 'Mentions it', { body: `about [work](yanota:${tag.id})` });
    renderAt(`/o/${tag.id}`);
    const tagged = within((await screen.findByText(/^Tagged/, { selector: 'h3' })).closest('section')!);
    expect(await tagged.findByText('Tagged note')).toBeInTheDocument();
    expect(tagged.getByText('Tagged meeting')).toBeInTheDocument();
    expect(tagged.getByText('Notes')).toBeInTheDocument();
    expect(tagged.getByText('Meetings')).toBeInTheDocument();
    expect(tagged.getByText('(2)')).toBeInTheDocument();
    expect(tagged.queryByText('Mentions it')).toBeNull();
    const linked = within((await screen.findByText('Linked from (1)')).closest('section')!);
    expect(linked.getByText('Mentions it')).toBeInTheDocument();
  });

  it('empty state, and color/description fields', async () => {
    const tag = await repo.ensureTag('lonely');
    renderAt(`/o/${tag.id}`);
    expect(await screen.findByText(/Nothing has this tag yet/)).toBeInTheDocument();
    expect(screen.getByText('Color', { selector: 'label' })).toBeInTheDocument();
    expect(screen.getByText('Description', { selector: 'label' })).toBeInTheDocument();
    expect(screen.queryByText('Tags', { selector: 'label' })).toBeNull();
  });

  it('renaming or recoloring a tag updates its pills everywhere', async () => {
    const tag = await repo.ensureTag('old');
    const n = await repo.create('note', 'n', { props: { tags: [tag.id] } });
    renderAt(`/o/${n.id}`);
    expect(await screen.findByRole('link', { name: '#old' })).toBeInTheDocument();
    await repo.update(tag.id, { title: 'new', props: { color: 'red' } });
    const pill = await screen.findByRole('link', { name: '#new' });
    expect(pill.parentElement!.getAttribute('style')).toContain('#dc2626');
  });

  it('deleting a tag warns how many objects have it, then untags them', async () => {
    const tag = await repo.ensureTag('work');
    const a = await repo.create('note', 'a', { props: { tags: [tag.id] } });
    await repo.create('task', 'b', { props: { tags: [tag.id] } });
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
    const user = userEvent.setup();
    renderAt(`/o/${tag.id}`);
    await screen.findByText('a');
    await user.click(screen.getByRole('button', { name: 'Delete' }));
    expect(confirm).toHaveBeenCalledWith('Delete tag “work”? It will be removed from 2 objects.');
    await waitFor(async () => expect(await tagCount()).toBe(0));
    expect(await tagsOf(a.id)).toEqual([]);
  });

  it('deleting an unused tag has no extra warning', async () => {
    const tag = await repo.ensureTag('unused');
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    const user = userEvent.setup();
    renderAt(`/o/${tag.id}`);
    await user.click(await screen.findByRole('button', { name: 'Delete' }));
    expect(confirm).toHaveBeenCalledWith('Delete tag “unused”?');
  });
});

describe('tags elsewhere', () => {
  it('lists show tag pills (type lists and the task board)', async () => {
    const tag = await repo.ensureTag('urgent');
    await repo.create('person', 'Anna', { props: { tags: [tag.id] } });
    await repo.create('task', 'Pay', { props: { tags: [tag.id] } });
    const { unmount } = renderAt('/type/person');
    expect(await screen.findByRole('link', { name: '#urgent' })).toBeInTheDocument();
    unmount();
    renderAt('/type/task');
    expect(await screen.findByRole('link', { name: '#urgent' })).toBeInTheDocument();
  });

  it('tags are an object type: listed in the sidebar and under /type/tag', async () => {
    await repo.ensureTag('work');
    renderAt('/type/tag');
    expect(await within(screen.getByRole('navigation')).findByRole('link', { name: /Tags/ })).toHaveAttribute('href', '/type/tag');
    expect(await within(document.querySelector('.page') as HTMLElement).findByText('work')).toBeInTheDocument();
  });

  it('creating a tag from Ctrl+K reuses an existing one with that name', async () => {
    const work = await repo.ensureTag('Work');
    const user = userEvent.setup();
    renderAt('/calendar');
    await user.keyboard('{Control>}k{/Control}');
    await user.type(screen.getByPlaceholderText('Search or create…'), 'work ');
    await user.click(screen.getByText('Create tag “work”'));
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent(`/o/${work.id}`));
    expect(await tagCount()).toBe(1);
  });
});
