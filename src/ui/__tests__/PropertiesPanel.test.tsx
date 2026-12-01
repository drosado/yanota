// @vitest-environment jsdom
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useLiveQuery } from 'dexie-react-hooks';
import { beforeEach, describe, expect, it } from 'vitest';
import { repo } from '../../app';
import { PropertiesPanel } from '../PropertiesPanel';
import { renderAt, resetDb } from './helpers';

beforeEach(resetDb);

/** Panel bound to the live object, like on the object page. */
function Live({ id }: { id: string }) {
  const obj = useLiveQuery(() => repo.get(id), [id]);
  return obj ? <PropertiesPanel obj={obj} /> : null;
}

const field = (label: string) => screen.getByText(label, { selector: 'label' }).parentElement!;
const props = async (id: string) => (await repo.get(id))!.props;

describe('PropertiesPanel', () => {
  it('shows the fields of the type, hiding hidden ones', async () => {
    const m = await repo.create('meeting', 'm');
    renderAt('/', <Live id={m.id} />);
    await screen.findByText('Start');
    expect(screen.getAllByRole('generic').filter((e) => e.className === 'prop').map((e) => e.querySelector('label')!.textContent)).toEqual([
      'Start',
      'End',
      'Location',
      'Attendees',
      'Project',
      'Tags',
    ]);
  });

  it('renders nothing for types without visible fields', async () => {
    const d = await repo.daily('2026-11-27');
    const { container } = renderAt('/', <Live id={d.id} />);
    await waitFor(() => expect(container.querySelector('.props')).toBeNull());
  });

  it('saves selects and dates immediately; clearing stores null', async () => {
    const t = await repo.create('task', 't');
    const user = userEvent.setup();
    renderAt('/', <Live id={t.id} />);
    await screen.findByText('Status');
    await user.selectOptions(within(field('Status')).getByRole('combobox'), 'done');
    await waitFor(async () => expect((await props(t.id)).status).toBe('done'));
    // Priority has no default, so it offers "—", which clears it.
    await user.selectOptions(within(field('Priority')).getByRole('combobox'), 'high');
    await waitFor(async () => expect((await props(t.id)).priority).toBe('high'));
    await user.selectOptions(within(field('Priority')).getByRole('combobox'), '');
    await waitFor(async () => expect((await props(t.id)).priority).toBeNull());

    const due = field('Due').querySelector('input')!;
    await user.type(due, '2026-12-24');
    await waitFor(async () => expect((await props(t.id)).due).toBe('2026-12-24'));
  });

  it('saves datetime fields', async () => {
    const m = await repo.create('meeting', 'm');
    const user = userEvent.setup();
    renderAt('/', <Live id={m.id} />);
    await screen.findByText('Start');
    await user.type(field('Start').querySelector('input')!, '2026-12-01T14:30');
    await waitFor(async () => expect((await props(m.id)).start).toBe('2026-12-01T14:30'));
  });

  it('text fields save on blur/Enter only, trimmed, empty → null', async () => {
    const p = await repo.create('person', 'p');
    const user = userEvent.setup();
    renderAt('/', <Live id={p.id} />);
    const input = (await screen.findByText('Organization')).parentElement!.querySelector('input')!;
    await user.type(input, '  ACME ');
    expect((await props(p.id)).organization).toBeUndefined();
    await user.keyboard('{Enter}');
    await waitFor(async () => expect((await props(p.id)).organization).toBe('ACME'));
    await user.clear(input);
    await user.tab();
    await waitFor(async () => expect((await props(p.id)).organization).toBeNull());
  });

  it('an outside update (e.g. sync) does not overwrite what is being typed (regression)', async () => {
    const p = await repo.create('person', 'p', { props: { role: 'old' } });
    const user = userEvent.setup();
    renderAt('/', <Live id={p.id} />);
    const input = await screen.findByDisplayValue('old');
    await user.clear(input);
    await user.type(input, 'typing');
    await repo.update(p.id, { props: { role: 'from sync' } });
    await new Promise((r) => setTimeout(r, 50));
    expect(input).toHaveValue('typing');
    await user.tab();
    await waitFor(async () => expect((await props(p.id)).role).toBe('typing'));
  });

  it('ref field: pick from the right type, then remove', async () => {
    await repo.create('project', 'Apollo');
    await repo.create('person', 'Apollo Creed');
    const t = await repo.create('task', 't');
    const user = userEvent.setup();
    renderAt('/', <Live id={t.id} />);
    await screen.findByText('Project');
    await user.click(within(field('Project')).getByRole('button', { name: /Set/ }));
    await user.type(screen.getByPlaceholderText('Choose project…'), 'apo');
    expect(await screen.findByText('Apollo')).toBeInTheDocument();
    expect(screen.queryByText('Apollo Creed')).toBeNull();
    await user.keyboard('{Enter}');
    const projectId = await waitFor(async () => {
      const v = (await props(t.id)).project;
      expect(v).toBeTruthy();
      return v as string;
    });
    expect(await within(field('Project')).findByRole('link', { name: /Apollo/ })).toHaveAttribute('href', `/o/${projectId}`);
    expect(within(field('Project')).queryByRole('button', { name: /Set/ })).toBeNull(); // single ref: no second "Set"
    await user.click(within(field('Project')).getByTitle('Remove'));
    await waitFor(async () => expect((await props(t.id)).project).toBeNull());
  });

  it('refs field: add several (no duplicates), create a new person inline', async () => {
    const anna = await repo.create('person', 'Anna');
    const m = await repo.create('meeting', 'm');
    const user = userEvent.setup();
    renderAt('/', <Live id={m.id} />);
    const add = async () => user.click(within(await screen.findByText('Attendees').then((l) => l.parentElement!)).getByRole('button', { name: /Add/ }));
    await add();
    await user.type(screen.getByPlaceholderText('Choose attendees…'), 'Anna');
    await user.click(await screen.findByText('Anna', { selector: '.picker-title' }));
    await add();
    await user.type(screen.getByPlaceholderText('Choose attendees…'), 'Anna');
    await user.click(await screen.findByText('Anna', { selector: '.picker-title' }));
    await add();
    await user.type(screen.getByPlaceholderText('Choose attendees…'), 'Zoe');
    await user.click(screen.getByText('Create person “Zoe”'));
    await waitFor(async () => expect((await props(m.id)).attendees).toHaveLength(2));
    expect((await props(m.id)).attendees![0]).toBe(anna.id);
    expect(await within(field('Attendees')).findByText('Zoe')).toBeInTheDocument();
  });

  it('shows "(missing)" for refs to objects that no longer exist', async () => {
    const t = await repo.create('task', 't', { props: { assignee: 'GHOST' } });
    renderAt('/', <Live id={t.id} />);
    expect(await screen.findByText('(missing)')).toBeInTheDocument();
  });
});
