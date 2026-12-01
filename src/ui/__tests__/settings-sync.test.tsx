// @vitest-environment jsdom
import { act, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { db, getDropboxAppKey, repo, setDropboxAppKey, syncManager, tokenStore } from '../../app';
import { finishDropboxAuth, startDropboxAuth } from '../../core/storage/dropbox';
import type { MemoryStorage } from '../../core/storage/memory';
import { DropboxCallback } from '../DropboxCallback';
import { syncLabel } from '../Sidebar';
import { renderAt, resetDb } from './helpers';

// Replace the Dropbox adapter with the in-memory one; keep everything else real.
const remotes: MemoryStorage[] = [];
vi.mock('../../core/storage/dropbox', async (importOriginal) => {
  const { MemoryStorage } = await import('../../core/storage/memory');
  return {
    ...(await importOriginal<object>()),
    startDropboxAuth: vi.fn(),
    finishDropboxAuth: vi.fn(),
    DropboxStorage: class extends MemoryStorage {
      constructor() {
        super();
        remotes.push(this);
      }
    },
  };
});

const TOKENS = { accessToken: 'A', refreshToken: 'R', expiresAt: Date.now() + 3600_000 };

beforeEach(async () => {
  await resetDb();
  localStorage.clear();
  remotes.length = 0;
  syncManager.connect();
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('Dropbox config', () => {
  it('stores the app key trimmed, and clears it', () => {
    setDropboxAppKey('  abc ');
    expect(getDropboxAppKey()).toBe('abc');
    setDropboxAppKey('');
    expect(localStorage.getItem('yanota.dropbox.appKey')).toBeNull();
  });

  it('token store round-trips and clears', () => {
    tokenStore.save(TOKENS);
    expect(tokenStore.load()).toEqual(TOKENS);
    tokenStore.save(null);
    expect(tokenStore.load()).toBeNull();
  });
});

describe('SyncManager', () => {
  it('stays local-only without an app key or tokens', () => {
    setDropboxAppKey('key');
    syncManager.connect();
    expect(syncManager.status.connected).toBe(false);
    expect(remotes).toHaveLength(0);
  });

  it('connects and syncs local objects once configured', async () => {
    await repo.create('note', 'hello');
    setDropboxAppKey('key');
    tokenStore.save(TOKENS);
    syncManager.connect();
    await waitFor(() => expect(syncManager.status).toMatchObject({ connected: true, state: 'idle', pending: 0 }));
    expect([...remotes[0].files.keys()]).toEqual([expect.stringMatching(/^notes\/.+\.md$/)]);
  });

  it('debounces scheduled syncs', () => {
    const syncNow = vi.spyOn(syncManager, 'syncNow').mockImplementation(() => {});
    vi.useFakeTimers();
    syncManager.schedule();
    vi.advanceTimersByTime(1500);
    syncManager.schedule();
    vi.advanceTimersByTime(1999);
    expect(syncNow).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(syncNow).toHaveBeenCalledTimes(1);
  });

  it('does not sync while offline', async () => {
    setDropboxAppKey('key');
    tokenStore.save(TOKENS);
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    syncManager.connect();
    expect(syncManager.status.state).toBe('idle');
    expect(syncManager.status.lastSync).toBeNull();
  });

  it('disconnect forgets the tokens and goes local-only', async () => {
    setDropboxAppKey('key');
    tokenStore.save(TOKENS);
    syncManager.connect();
    syncManager.disconnect();
    expect(tokenStore.load()).toBeNull();
    expect(syncManager.status.connected).toBe(false);
  });

  it('init wires local edits, window focus and coming online to sync', async () => {
    setDropboxAppKey('key');
    tokenStore.save(TOKENS);
    const schedule = vi.spyOn(syncManager, 'schedule');
    const syncNow = vi.spyOn(syncManager, 'syncNow');
    const interval = vi.spyOn(window, 'setInterval');
    syncManager.init();
    expect(interval).toHaveBeenCalledWith(expect.any(Function), 30_000);
    await repo.create('note', 'x');
    expect(schedule).toHaveBeenCalled();
    syncNow.mockClear();
    window.dispatchEvent(new Event('focus'));
    window.dispatchEvent(new Event('online'));
    expect(syncNow).toHaveBeenCalledTimes(2);
  });

  it('the sidebar reflects the live status', async () => {
    renderAt('/calendar');
    expect(await screen.findByText('⚪ Local only — connect Dropbox')).toBeInTheDocument();
    setDropboxAppKey('key');
    tokenStore.save(TOKENS);
    act(() => syncManager.connect());
    expect(await screen.findByText(/🟢 Synced \d/)).toBeInTheDocument();
  });
});

describe('syncLabel', () => {
  const base = { connected: true, lastSync: null, error: null, pending: 0 } as const;
  it.each([
    [{ ...base, connected: false, state: 'idle' }, '⚪ Local only — connect Dropbox'],
    [{ ...base, state: 'syncing' }, '🔄 Syncing…'],
    [{ ...base, state: 'error' }, '⚠️ Sync error'],
    [{ ...base, state: 'unauthorized' }, '🔒 Reconnect Dropbox'],
    [{ ...base, state: 'idle' }, '🟢 Synced'],
    [{ ...base, state: 'idle', pending: 2 }, '🟢 Synced · 2 pending'],
  ] as const)('%o → %s', (status, label) => {
    expect(syncLabel(status)).toBe(label);
  });

  it('includes the time of the last sync', () => {
    expect(syncLabel({ ...base, state: 'idle', lastSync: '2026-11-27T10:05:00Z' })).toMatch(/^🟢 Synced \d{1,2}:\d{2}/);
  });
});

describe('Settings page', () => {
  it('connect needs an app key, stores it and starts OAuth with the callback URL', async () => {
    const user = userEvent.setup();
    renderAt('/settings');
    const connect = await screen.findByRole('button', { name: 'Connect Dropbox' });
    expect(connect).toBeDisabled();
    await user.type(screen.getByPlaceholderText(/a1b2c3/), 'mykey');
    await user.click(connect);
    expect(getDropboxAppKey()).toBe('mykey');
    expect(startDropboxAuth).toHaveBeenCalledWith('mykey', `${window.location.origin}/auth/dropbox`);
    expect(screen.getByText(`${window.location.origin}/auth/dropbox`)).toBeInTheDocument(); // setup help
  });

  it('when connected: sync now, disconnect', async () => {
    setDropboxAppKey('key');
    tokenStore.save(TOKENS);
    syncManager.connect();
    const syncNow = vi.spyOn(syncManager, 'syncNow');
    const user = userEvent.setup();
    renderAt('/settings');
    await user.click(await screen.findByRole('button', { name: 'Sync now' }));
    expect(syncNow).toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Disconnect' }));
    expect(tokenStore.load()).toBeNull();
  });

  it('re-download warns about unsynced changes and clears the local copy', async () => {
    setDropboxAppKey('key');
    tokenStore.save(TOKENS);
    await repo.create('note', 'unsynced');
    const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
    const user = userEvent.setup();
    renderAt('/settings');
    await user.click(await screen.findByRole('button', { name: 'Re-download from Dropbox' }));
    expect(confirm.mock.calls[0][0]).toMatch(/1 local change\(s\).*LOST/);
    expect(await db.objects.count()).toBe(1);
    await user.click(screen.getByRole('button', { name: 'Re-download from Dropbox' }));
    await waitFor(async () => expect(await db.objects.count()).toBe(0));
  });

  it('shows sync errors', async () => {
    setDropboxAppKey('key');
    tokenStore.save(TOKENS);
    syncManager.connect();
    await waitFor(() => expect(syncManager.status.state).toBe('idle'));
    vi.spyOn(remotes[0], 'list').mockRejectedValueOnce(new Error('Dropbox is down'));
    renderAt('/settings');
    act(() => syncManager.syncNow());
    expect(await screen.findByText('Dropbox is down')).toBeInTheDocument();
  });
});

describe('Dropbox OAuth callback page', () => {
  it('saves the tokens, connects and returns to settings', async () => {
    vi.mocked(finishDropboxAuth).mockResolvedValueOnce(TOKENS);
    setDropboxAppKey('key');
    window.history.replaceState(null, '', '/auth/dropbox?code=C&state=S');
    renderAt('/auth/dropbox', <DropboxCallback />);
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/settings'));
    expect(finishDropboxAuth).toHaveBeenCalledWith('key', `${window.location.origin}/auth/dropbox`, new URLSearchParams('code=C&state=S'));
    expect(tokenStore.load()).toEqual(TOKENS);
    expect(syncManager.status.connected).toBe(true);
  });

  it('shows the error when the exchange fails', async () => {
    vi.mocked(finishDropboxAuth).mockRejectedValueOnce(new Error('state mismatch'));
    renderAt('/auth/dropbox', <DropboxCallback />);
    expect(await screen.findByText('Dropbox connection failed: state mismatch')).toBeInTheDocument();
  });
});
