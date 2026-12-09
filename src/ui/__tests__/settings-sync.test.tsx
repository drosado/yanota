// @vitest-environment jsdom
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { calendarRules, db, getDropboxAppKey, repo, setDropboxAppKey, syncManager, tokenStore } from '../../app';
import { BUILTIN_DROPBOX_APP_KEY, sourceUrl } from '../../config';
import { finishDropboxAuth, startDropboxAuth, type TokenStore } from '../../core/storage/dropbox';
import type { MemoryStorage } from '../../core/storage/memory';
import { DropboxCallback } from '../DropboxCallback';
import { syncLabel } from '../Sidebar';
import { renderAt, resetDb } from './helpers';

// Replace the Dropbox adapter with the in-memory one; keep everything else real.
const remotes: MemoryStorage[] = [];
/** Refresh tokens each revoke() was called with; `revokeError` makes the next revoke fail. */
const revoked: (string | undefined)[] = [];
let revokeError: Error | null = null;
vi.mock('../../core/storage/dropbox', async (importOriginal) => {
  const { MemoryStorage } = await import('../../core/storage/memory');
  return {
    ...(await importOriginal<object>()),
    startDropboxAuth: vi.fn(async () => {}),
    finishDropboxAuth: vi.fn(),
    DropboxStorage: class extends MemoryStorage {
      constructor(
        _key: string,
        private store: TokenStore,
      ) {
        super();
        remotes.push(this);
      }
      async revoke() {
        revoked.push(this.store.load()?.refreshToken);
        if (revokeError) {
          const e = revokeError;
          revokeError = null;
          throw e;
        }
      }
    },
  };
});

const TOKENS = { accessToken: 'A', refreshToken: 'R', expiresAt: Date.now() + 3600_000 };

beforeEach(async () => {
  await resetDb();
  localStorage.clear();
  remotes.length = 0;
  revoked.length = 0;
  revokeError = null;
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

  it('disconnect revokes the token at Dropbox, forgets it and goes local-only', async () => {
    tokenStore.save(TOKENS);
    syncManager.connect();
    await syncManager.disconnect();
    expect(revoked).toEqual(['R']);
    expect(tokenStore.load()).toBeNull();
    expect(syncManager.status.connected).toBe(false);
  });

  it('disconnect still disconnects when revocation fails (e.g. offline)', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    tokenStore.save(TOKENS);
    syncManager.connect();
    revokeError = new Error('offline');
    await syncManager.disconnect();
    expect(revoked).toEqual(['R']);
    expect(tokenStore.load()).toBeNull();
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

  it('init follows calendar rules changed in another tab', () => {
    syncManager.init();
    const reload = vi.spyOn(calendarRules, 'reload');
    window.dispatchEvent(new StorageEvent('storage', { key: 'yanota.preferences' }));
    expect(reload).not.toHaveBeenCalled();
    window.dispatchEvent(new StorageEvent('storage', { key: 'yanota.calendar.rules' }));
    expect(reload).toHaveBeenCalled();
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
  it('Connect Dropbox works with no setup, using yanota\'s built-in app key', async () => {
    const user = userEvent.setup();
    renderAt('/settings');
    const connect = await screen.findByRole('button', { name: 'Connect Dropbox' });
    expect(connect).toBeEnabled();
    expect(getDropboxAppKey()).toBe(BUILTIN_DROPBOX_APP_KEY);
    await user.click(connect);
    expect(startDropboxAuth).toHaveBeenCalledWith(BUILTIN_DROPBOX_APP_KEY, `${window.location.origin}/auth/dropbox`);
    expect(screen.getByText(/Not connected: notes are only in this browser/)).toBeInTheDocument();
  });

  it('shows why Connect Dropbox failed instead of doing nothing', async () => {
    vi.mocked(startDropboxAuth).mockRejectedValueOnce(new Error('crypto.subtle is undefined'));
    const user = userEvent.setup();
    renderAt('/settings');
    await user.click(await screen.findByRole('button', { name: 'Connect Dropbox' }));
    expect(await screen.findByText(/Could not start the Dropbox sign-in: crypto.subtle is undefined/)).toBeInTheDocument();
  });

  it('Advanced: a per-browser app key overrides the built-in one, and can be cleared', async () => {
    const user = userEvent.setup();
    renderAt('/settings');
    await user.click(await screen.findByText('Advanced: use your own Dropbox app'));
    const advanced = within(screen.getByText('Advanced: use your own Dropbox app').closest('details')!);
    expect(advanced.getByText(`${window.location.origin}/auth/dropbox`)).toBeInTheDocument(); // redirect URI to register
    const save = advanced.getByRole('button', { name: 'Save' });
    expect(save).toBeDisabled();
    await user.type(screen.getByRole('textbox', { name: 'Your Dropbox app key' }), '  mykey ');
    await user.click(save);
    expect(getDropboxAppKey()).toBe('mykey');
    await user.click(screen.getByRole('button', { name: 'Connect Dropbox' }));
    expect(startDropboxAuth).toHaveBeenLastCalledWith('mykey', `${window.location.origin}/auth/dropbox`);
    await user.click(screen.getByRole('button', { name: /Use yanota.s app/ }));
    expect(getDropboxAppKey()).toBe(BUILTIN_DROPBOX_APP_KEY);
  });

  it('when connected: sync now, disconnect (revokes); Reconnect only when Dropbox needs a new login', async () => {
    tokenStore.save(TOKENS);
    syncManager.connect();
    await waitFor(() => expect(syncManager.status.state).toBe('idle'));
    const syncNow = vi.spyOn(syncManager, 'syncNow');
    const user = userEvent.setup();
    renderAt('/settings');
    await user.click(await screen.findByRole('button', { name: 'Sync now' }));
    expect(syncNow).toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: 'Reconnect' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Disconnect' }));
    await waitFor(() => expect(tokenStore.load()).toBeNull());
    expect(revoked).toEqual(['R']);
  });

  it('shows Reconnect when Dropbox rejected the login', async () => {
    tokenStore.save(TOKENS);
    syncManager.connect();
    await waitFor(() => expect(syncManager.status.state).toBe('idle'));
    const { AuthError } = await import('../../core/storage/types');
    vi.spyOn(remotes[0], 'list').mockRejectedValueOnce(new AuthError('expired'));
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const user = userEvent.setup();
    renderAt('/settings');
    act(() => syncManager.syncNow());
    await user.click(await screen.findByRole('button', { name: 'Reconnect' }));
    expect(startDropboxAuth).toHaveBeenCalledWith(BUILTIN_DROPBOX_APP_KEY, `${window.location.origin}/auth/dropbox`);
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

describe('Settings → About', () => {
  it('states the licence and links the source, the GPL text and the third-party licences', async () => {
    renderAt('/settings');
    expect(await screen.findByText(/GNU General Public License, version 3 or \(at your\s+option\) any later version/)).toBeInTheDocument();
    // The exact commit in CI builds (GITHUB_SHA), the repository otherwise.
    expect(screen.getByRole('link', { name: 'Source code' })).toHaveAttribute('href', sourceUrl());
    expect(sourceUrl()).toMatch(/^https:\/\/github\.com\/drosado\/yanota(\/tree\/[0-9a-f]{7,40})?$/);
    expect(screen.getByRole('link', { name: 'GNU GPL v3' })).toHaveAttribute('href', 'https://github.com/drosado/yanota/blob/master/LICENSE');
    expect(screen.getByRole('link', { name: 'Third-party licences' })).toHaveAttribute('href', '/licenses.txt');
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

  it('reconnecting revokes the previous token after saving the new one', async () => {
    tokenStore.save({ ...TOKENS, refreshToken: 'OLD' });
    vi.mocked(finishDropboxAuth).mockResolvedValueOnce({ ...TOKENS, refreshToken: 'NEW' });
    renderAt('/auth/dropbox', <DropboxCallback />);
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/settings'));
    expect(tokenStore.load()?.refreshToken).toBe('NEW');
    await waitFor(() => expect(revoked).toEqual(['OLD']));
  });

  it('shows the error when the exchange fails', async () => {
    vi.mocked(finishDropboxAuth).mockRejectedValueOnce(new Error('state mismatch'));
    renderAt('/auth/dropbox', <DropboxCallback />);
    expect(await screen.findByText('Dropbox connection failed: state mismatch')).toBeInTheDocument();
  });
});
