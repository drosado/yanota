// @vitest-environment jsdom
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GOOGLE_SCOPES } from '../../core/google';
import { connectGoogle, GOOGLE_AUTH_CHANNEL, googleAccounts, isExpired, setGoogleClientId } from '../googleAccounts';
import { renderAt, resetDb } from './helpers';

const HOUR = 3600_000;

/** Google's APIs as fetch sees them: the token `tok-<email>` belongs to <email>. */
function fakeGoogleApi() {
  const revoked: string[] = [];
  vi.stubGlobal('fetch', vi.fn(async (input: string, init: RequestInit = {}) => {
    const url = new URL(input);
    const token = ((init.headers as Record<string, string> | undefined)?.Authorization ?? '').replace('Bearer ', '');
    if (url.href === 'https://oauth2.googleapis.com/revoke') {
      revoked.push(new URLSearchParams(String(init.body)).get('token')!);
      return new Response(null, { status: 200 });
    }
    if (token === 'tok-expired') return new Response('{}', { status: 401 });
    if (url.pathname === '/v1/userinfo') return new Response(JSON.stringify({ email: token.replace('tok-', '') }));
    if (url.pathname.endsWith('/calendarList')) {
      return new Response(JSON.stringify({ items: [{ id: 'w', summary: 'Team' }, { id: 'p', summary: 'Mine', primary: true }] }));
    }
    return new Response('not found', { status: 404 });
  }));
  return revoked;
}

/**
 * window.open stand-in: "signs in" as `email` by posting Google's redirect fragment on the channel,
 * as the /auth/google page does. Records the sign-in URLs.
 */
function fakeSignInWindow(email: string | (() => string), extra: Record<string, string> = {}) {
  const urls: URL[] = [];
  vi.spyOn(window, 'open').mockImplementation((u) => {
    const url = new URL(String(u));
    urls.push(url);
    const who = typeof email === 'function' ? email() : email;
    const fragment = '#' + new URLSearchParams({ access_token: `tok-${who}`, expires_in: '3599', scope: GOOGLE_SCOPES.join(' '), state: url.searchParams.get('state')!, ...extra });
    setTimeout(() => {
      const c = new BroadcastChannel(GOOGLE_AUTH_CHANNEL);
      c.postMessage({ fragment: '#state=someone-else&access_token=x&expires_in=1' }); // another tab's sign-in: ignored
      c.postMessage({ fragment });
      c.close();
    }, 5);
    return {} as Window;
  });
  return urls;
}

beforeEach(async () => {
  await resetDb();
  localStorage.clear();
  googleAccounts.reload();
  setGoogleClientId('test-client.apps.googleusercontent.com');
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('Google accounts', () => {
  it('connecting stores the account under the email Google reports; a second account is added beside it', async () => {
    fakeGoogleApi();
    const urls = fakeSignInWindow(() => (urls.length === 1 ? 'me@gmail.com' : 'me@work.example'));
    const a = await connectGoogle();
    expect(a).toMatchObject({ email: 'me@gmail.com', accessToken: 'tok-me@gmail.com' });
    expect(a.expiresAt).toBeGreaterThan(Date.now() + HOUR - 60_000);
    await connectGoogle();
    expect(googleAccounts.list().map((x) => x.email)).toEqual(['me@gmail.com', 'me@work.example']);
    expect(urls[0].searchParams.get('client_id')).toBe('test-client.apps.googleusercontent.com');
    expect(urls[0].searchParams.get('redirect_uri')).toBe(`${window.location.origin}/auth/google`);
  });

  it('reconnecting asks Google for that account and replaces its token, matching the email case-insensitively', async () => {
    fakeGoogleApi();
    googleAccounts.put({ email: 'Me@Gmail.com', accessToken: 'old', expiresAt: 0 });
    const urls = fakeSignInWindow('me@gmail.com');
    await connectGoogle({ loginHint: 'Me@Gmail.com' });
    expect(urls[0].searchParams.get('login_hint')).toBe('Me@Gmail.com');
    expect(googleAccounts.list()).toHaveLength(1);
    expect(googleAccounts.get('ME@gmail.com')!.accessToken).toBe('tok-me@gmail.com');
  });

  it('a blocked window, a Google error, cancelling and a missing client ID are reported, and nothing is stored', async () => {
    fakeGoogleApi();
    vi.spyOn(window, 'open').mockReturnValue(null);
    await expect(connectGoogle()).rejects.toThrow(/allow pop-ups/);
    vi.restoreAllMocks();
    fakeSignInWindow('me@gmail.com', { error: 'access_denied' });
    await expect(connectGoogle()).rejects.toThrow(/access_denied/);
    vi.restoreAllMocks();
    vi.spyOn(window, 'open').mockReturnValue({} as Window); // the user never finishes
    const abort = new AbortController();
    const pending = connectGoogle({ signal: abort.signal });
    abort.abort();
    await expect(pending).rejects.toThrow(/cancelled/);
    setGoogleClientId('');
    await expect(connectGoogle()).rejects.toThrow(/client ID/);
    expect(googleAccounts.list()).toEqual([]);
  });

  it('an already-aborted signal rejects without waiting for the sign-in window', async () => {
    vi.spyOn(window, 'open').mockReturnValue({} as Window);
    const abort = new AbortController();
    abort.abort();
    await expect(connectGoogle({ signal: abort.signal })).rejects.toThrow(/cancelled/);
  });

  it('another tab changing the accounts is picked up, so a later save keeps them', () => {
    googleAccounts.put({ email: 'a@x.example', accessToken: 't', expiresAt: 5 });
    const other = [{ email: 'a@x.example', accessToken: 't', expiresAt: 5 }, { email: 'b@x.example', accessToken: 'u', expiresAt: 5 }];
    localStorage.setItem('yanota.google.accounts', JSON.stringify(other));
    window.dispatchEvent(new StorageEvent('storage', { key: 'yanota.google.accounts' }));
    googleAccounts.put({ email: 'c@x.example', accessToken: 'v', expiresAt: 5 });
    expect(googleAccounts.list().map((a) => a.email)).toEqual(['a@x.example', 'b@x.example', 'c@x.example']);
  });

  it('disconnecting forgets the account and revokes a still-valid token; an expired one is just forgotten', async () => {
    const revoked = fakeGoogleApi();
    googleAccounts.put({ email: 'a@x.example', accessToken: 'valid', expiresAt: Date.now() + HOUR });
    googleAccounts.put({ email: 'b@x.example', accessToken: 'stale', expiresAt: Date.now() + 30_000 });
    await googleAccounts.disconnect('A@x.example');
    await googleAccounts.disconnect('b@x.example');
    expect(revoked).toEqual(['valid']);
    expect(googleAccounts.list()).toEqual([]);
  });

  it('a token within a minute of expiry counts as expired; corrupt stored accounts are ignored', () => {
    expect(isExpired({ expiresAt: 1_000_000 }, 1_000_000 - 61_000)).toBe(false);
    expect(isExpired({ expiresAt: 1_000_000 }, 1_000_000 - 59_000)).toBe(true);
    localStorage.setItem('yanota.google.accounts', '[{"email":1},{"email":"ok@x","accessToken":"t","expiresAt":5},"junk"]');
    googleAccounts.reload();
    expect(googleAccounts.list().map((a) => a.email)).toEqual(['ok@x']);
    localStorage.setItem('yanota.google.accounts', '{broken');
    googleAccounts.reload();
    expect(googleAccounts.list()).toEqual([]);
  });
});

describe('Settings → Google accounts', () => {
  it('without a client ID, asks for one and offers the field', async () => {
    setGoogleClientId('');
    renderAt('/settings');
    expect(await screen.findByText(/To connect Google, add your own OAuth client ID/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Connect a Google account/ })).not.toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Your Google client ID' })).toBeInTheDocument();
  });

  it('saving a client ID enables connecting; removing it asks for one again', async () => {
    setGoogleClientId('');
    const user = userEvent.setup();
    renderAt('/settings');
    const field = await screen.findByRole('textbox', { name: 'Your Google client ID' });
    const row = within(field.closest('.row') as HTMLElement);
    await user.type(field, '  mine.apps.googleusercontent.com ');
    await user.click(row.getByRole('button', { name: 'Save' }));
    expect(localStorage.getItem('yanota.google.clientId')).toBe('mine.apps.googleusercontent.com');
    expect(await screen.findByRole('button', { name: 'Connect a Google account' })).toBeInTheDocument();
    expect(row.getByRole('button', { name: 'Save' })).toBeDisabled();
    await user.click(row.getByRole('button', { name: 'Remove' }));
    expect(localStorage.getItem('yanota.google.clientId')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Connect a Google account' })).not.toBeInTheDocument();
  });

  it('Cancel stops waiting for the sign-in window, without an error', async () => {
    vi.spyOn(window, 'open').mockReturnValue({} as Window); // the window never answers
    const user = userEvent.setup();
    renderAt('/settings');
    await user.click(await screen.findByRole('button', { name: 'Connect a Google account' }));
    expect(screen.getByText('Waiting for the Google sign-in window…')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(await screen.findByRole('button', { name: 'Connect a Google account' })).toBeInTheDocument();
    expect(screen.queryByText('Waiting for the Google sign-in window…')).not.toBeInTheDocument();
    expect(document.querySelector('.error')).toBeNull();
    expect(googleAccounts.list()).toEqual([]);
  });

  it('a calendar list that fails for another reason than the token shows the error and keeps the account connected', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('backend down', { status: 503 })));
    googleAccounts.put({ email: 'me@gmail.com', accessToken: 'tok', expiresAt: Date.now() + HOUR });
    const user = userEvent.setup();
    renderAt('/settings');
    const row = within(await screen.findByRole('listitem', { name: 'me@gmail.com' }));
    await user.click(row.getByRole('button', { name: 'Show calendars' }));
    expect(await row.findByText('Google API 503: backend down')).toBeInTheDocument();
    expect(googleAccounts.get('me@gmail.com')!.expiresAt).toBeGreaterThan(Date.now());
  });

  it('connects two accounts, lists an account’s calendars, and disconnects', async () => {
    fakeGoogleApi();
    const urls = fakeSignInWindow(() => (urls.length === 1 ? 'me@gmail.com' : 'me@work.example'));
    const user = userEvent.setup();
    renderAt('/settings');
    await user.click(await screen.findByRole('button', { name: 'Connect a Google account' }));
    const personal = await screen.findByRole('listitem', { name: 'me@gmail.com' });
    expect(within(personal).getByText('Connected')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Connect another Google account' }));
    await screen.findByRole('listitem', { name: 'me@work.example' });
    await user.click(within(personal).getByRole('button', { name: 'Show calendars' }));
    const cals = await within(personal).findByRole('list', { name: 'Calendars of me@gmail.com' });
    expect(within(cals).getAllByRole('listitem').map((li) => li.textContent)).toEqual(['Mine (primary)', 'Team']);
    await user.click(within(personal).getByRole('button', { name: 'Disconnect' }));
    await waitFor(() => expect(screen.queryByRole('listitem', { name: 'me@gmail.com' })).not.toBeInTheDocument());
    expect(googleAccounts.list().map((a) => a.email)).toEqual(['me@work.example']);
  });

  it('an expired account offers Reconnect; Google rejecting a token marks the account expired', async () => {
    fakeGoogleApi();
    googleAccounts.put({ email: 'old@x.example', accessToken: 'tok-old@x.example', expiresAt: 0 });
    googleAccounts.put({ email: 'revoked@x.example', accessToken: 'tok-expired', expiresAt: Date.now() + HOUR });
    fakeSignInWindow('old@x.example');
    const user = userEvent.setup();
    renderAt('/settings');
    const old = await screen.findByRole('listitem', { name: 'old@x.example' });
    expect(within(old).getByText('Needs reconnect')).toBeInTheDocument();
    await user.click(within(old).getByRole('button', { name: 'Reconnect' }));
    await waitFor(() => expect(within(screen.getByRole('listitem', { name: 'old@x.example' })).getByText('Connected')).toBeInTheDocument());
    const revoked = screen.getByRole('listitem', { name: 'revoked@x.example' });
    await user.click(within(revoked).getByRole('button', { name: 'Show calendars' }));
    await waitFor(() => expect(within(screen.getByRole('listitem', { name: 'revoked@x.example' })).getByText('Needs reconnect')).toBeInTheDocument());
  });

  it('a token rejected after the account was reconnected leaves the new token in place', async () => {
    // Every request (the row's, and the calendar pickers' in the section below) waits, then gets a 401.
    const pending: ((r: Response) => void)[] = [];
    const reject401 = () => pending.splice(0).forEach((r) => r(new Response('{}', { status: 401 })));
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>((r) => pending.push(r))));
    googleAccounts.put({ email: 'gone@x.example', accessToken: 'tok-gone', expiresAt: Date.now() + HOUR });
    const user = userEvent.setup();
    renderAt('/settings');
    const row = await screen.findByRole('listitem', { name: 'gone@x.example' });
    await user.click(within(row).getByRole('button', { name: 'Show calendars' }));
    googleAccounts.put({ email: 'gone@x.example', accessToken: 'tok-new', expiresAt: Date.now() + HOUR }); // reconnected meanwhile
    reject401();
    await new Promise((r) => setTimeout(r, 20));
    expect(googleAccounts.get('gone@x.example')).toMatchObject({ accessToken: 'tok-new' });
    expect(isExpired(googleAccounts.get('gone@x.example')!)).toBe(false);
  });

  it('an account turns to Needs reconnect when its token expires, without other updates', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    try {
      googleAccounts.put({ email: 'soon@x.example', accessToken: 't', expiresAt: Date.now() + 61_000 + 500 });
      renderAt('/settings');
      await vi.waitFor(() => expect(screen.getByRole('listitem', { name: 'soon@x.example' })).toHaveTextContent('Connected'));
      await act(async () => void vi.advanceTimersByTime(2_000));
      expect(screen.getByRole('listitem', { name: 'soon@x.example' })).toHaveTextContent('Needs reconnect');
    } finally {
      vi.useRealTimers();
    }
  });

  it('reconnecting as a different account keeps both and says the first one still needs reconnecting', async () => {
    fakeGoogleApi();
    googleAccounts.put({ email: 'work@x.example', accessToken: 'old', expiresAt: 0 });
    fakeSignInWindow('me@gmail.com'); // the user picks another account in Google's window
    const user = userEvent.setup();
    renderAt('/settings');
    await user.click(within(await screen.findByRole('listitem', { name: 'work@x.example' })).getByRole('button', { name: 'Reconnect' }));
    expect(await screen.findByText('Signed in as me@gmail.com, so work@x.example still needs reconnecting.')).toBeInTheDocument();
    expect(within(screen.getByRole('listitem', { name: 'work@x.example' })).getByText('Needs reconnect')).toBeInTheDocument();
    expect(within(screen.getByRole('listitem', { name: 'me@gmail.com' })).getByText('Connected')).toBeInTheDocument();
  });
});
