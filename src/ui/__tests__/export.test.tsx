// @vitest-environment jsdom
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { strFromU8, unzipSync } from 'fflate';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { db, repo } from '../../app';
import { downloadFile } from '../download';
import { renderAt, resetDb } from './helpers';

vi.mock('../download', () => ({ downloadFile: vi.fn() }));

beforeEach(resetDb);
afterEach(() => vi.mocked(downloadFile).mockClear());

describe('Settings → Backup', () => {
  it('shows how many objects there are; export is disabled when there are none', async () => {
    renderAt('/settings');
    expect(await screen.findByText(/^0 objects in this browser/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Export as .zip' })).toBeDisabled();
    await repo.create('note', 'one');
    expect(await screen.findByText(/^1 object in this browser/)).toBeInTheDocument();
  });

  it('downloads a zip of all objects as Markdown, named with the date', async () => {
    const n = await repo.create('note', 'Plan', { body: 'ship it' });
    await repo.update('daily-2026-12-01', { body: 'today' });
    const gone = await repo.create('note', 'gone');
    await db.objects.update(gone.id, { remoteRev: 'r1' });
    await repo.remove(gone.id); // tombstone: not exported
    const user = userEvent.setup();
    renderAt('/settings');
    const button = await screen.findByRole('button', { name: 'Export as .zip' });
    await waitFor(() => expect(button).toBeEnabled()); // disabled until the object count has loaded
    await user.click(button);
    await waitFor(() => expect(downloadFile).toHaveBeenCalledTimes(1));
    const [name, data, type] = vi.mocked(downloadFile).mock.calls[0];
    expect(name).toMatch(/^yanota-export-\d{4}-\d{2}-\d{2}\.zip$/);
    expect(type).toBe('application/zip');
    const files = unzipSync(data);
    expect(Object.keys(files).sort()).toEqual(['daily/2026-12-01.md', `notes/${n.id}.md`]);
    expect(strFromU8(files[`notes/${n.id}.md`])).toContain('title: Plan');
  });
});
