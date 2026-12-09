import { afterEach, describe, expect, it, vi } from 'vitest';
import { GOOGLE_SCOPES, GoogleApi, googleAuthUrl, GoogleCalendarApi, GoogleNotFoundError, parseGoogleRedirect, revokeGoogleToken } from '../google';
import { AuthError } from '../storage/types';

const SCOPE = GOOGLE_SCOPES.join(' ');
const fragment = (p: Record<string, string>) => '#' + new URLSearchParams(p).toString();

afterEach(() => vi.unstubAllGlobals());

describe('googleAuthUrl', () => {
  it('asks for a token with the calendar scopes; a hint picks the account, otherwise Google lets the user choose', () => {
    const u = new URL(googleAuthUrl({ clientId: 'cid', redirectUri: 'http://localhost:5173/auth/google', state: 's1' }));
    expect(u.origin + u.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth');
    expect(Object.fromEntries(u.searchParams)).toMatchObject({
      client_id: 'cid',
      redirect_uri: 'http://localhost:5173/auth/google',
      response_type: 'token',
      scope: SCOPE,
      state: 's1',
      prompt: 'select_account',
    });
    const hinted = new URL(googleAuthUrl({ clientId: 'cid', redirectUri: 'r', state: 's', loginHint: 'me@work.example' }));
    expect(hinted.searchParams.get('login_hint')).toBe('me@work.example');
    expect(hinted.searchParams.has('prompt')).toBe(false);
  });
});

describe('parseGoogleRedirect', () => {
  it('returns the token and when it expires', () => {
    expect(parseGoogleRedirect(fragment({ access_token: 'tok', expires_in: '3599', scope: SCOPE, state: 's1' }), 's1', 1000)).toEqual({
      accessToken: 'tok',
      expiresAt: 1000 + 3599_000,
    });
  });

  it('rejects errors, a foreign state, a missing token and a partial grant', () => {
    const bad = [
      [fragment({ error: 'access_denied', state: 's1' }), /access_denied/],
      [fragment({ access_token: 'tok', expires_in: '3599', scope: SCOPE, state: 'other' }), /state mismatch/],
      [fragment({ access_token: 'tok', expires_in: '3599', scope: SCOPE }), /state mismatch/],
      [fragment({ expires_in: '3599', scope: SCOPE, state: 's1' }), /no token/],
      [fragment({ access_token: 'tok', expires_in: '3599', scope: 'openid email', state: 's1' }), /calendar access/],
    ] as const;
    for (const [f, msg] of bad) expect(() => parseGoogleRedirect(f, 's1'), f).toThrow(msg);
    expect(() => parseGoogleRedirect(fragment({ error: 'x', state: 's1' }), 's1')).toThrow(AuthError);
    expect(() => parseGoogleRedirect(fragment({ access_token: 't', expires_in: '1', scope: SCOPE, state: '' }), '')).toThrow(/state/);
  });
});

/** Stubs fetch with one handler; records the requests. */
function mockFetch(handler: (url: URL, init: RequestInit) => Response) {
  const calls: { url: URL; init: RequestInit }[] = [];
  vi.stubGlobal('fetch', vi.fn(async (input: string, init: RequestInit = {}) => {
    const url = new URL(input);
    calls.push({ url, init });
    return handler(url, init);
  }));
  return calls;
}
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

describe('GoogleApi', () => {
  it('reads the account email with the bearer token', async () => {
    const calls = mockFetch(() => json({ email: 'me@example.com', sub: '1' }));
    expect(await new GoogleApi('tok').email()).toBe('me@example.com');
    expect(calls[0].url.toString()).toBe('https://openidconnect.googleapis.com/v1/userinfo');
    expect((calls[0].init.headers as Record<string, string>).Authorization).toBe('Bearer tok');
  });

  it('keeps the caller’s headers whatever form they are given in', async () => {
    const calls = mockFetch(() => json({ email: 'me@example.com' }));
    await (new GoogleApi('tok') as unknown as { request: (u: string, i: RequestInit) => Promise<unknown> }).request('https://www.googleapis.com/x', {
      headers: new Headers({ 'Content-Type': 'application/json' }),
    });
    expect(calls[0].init.headers).toEqual({ 'content-type': 'application/json', Authorization: 'Bearer tok' });
  });

  it('lists writable calendars across pages, primary first', async () => {
    const calls = mockFetch((url) =>
      url.searchParams.get('pageToken')
        ? json({ items: [{ id: 'c3', summary: 'Alpha' }] })
        : json({ items: [{ id: 'c1', summary: 'Zeta' }, { id: 'me@example.com', summary: 'me@example.com', summaryOverride: 'Me', primary: true }], nextPageToken: 'p2' }),
    );
    expect(await new GoogleApi('tok').calendars()).toEqual([
      { id: 'me@example.com', name: 'Me', primary: true },
      { id: 'c3', name: 'Alpha', primary: false },
      { id: 'c1', name: 'Zeta', primary: false },
    ]);
    expect(calls.map((c) => c.url.searchParams.get('minAccessRole'))).toEqual(['writer', 'writer']);
    expect(calls[1].url.searchParams.get('pageToken')).toBe('p2');
  });

  it('a 401 is an AuthError (expired or revoked); other failures are plain errors', async () => {
    mockFetch(() => json({ error: 'invalid' }, 401));
    await expect(new GoogleApi('old').email()).rejects.toBeInstanceOf(AuthError);
    mockFetch(() => json({ error: 'boom' }, 500));
    const e = await new GoogleApi('tok').calendars().catch((x: unknown) => x);
    expect(e).toBeInstanceOf(Error);
    expect(e).not.toBeInstanceOf(AuthError);
  });

  it('fails when Google returns no email', async () => {
    mockFetch(() => json({ sub: '1' }));
    await expect(new GoogleApi('tok').email()).rejects.toThrow('Google did not return the account email');
  });

  it('a calendar event that is gone is GoogleNotFoundError on update; delete counts it as deleted, other failures throw', async () => {
    let status = 404;
    mockFetch(() => json({}, status));
    const api = new GoogleCalendarApi('tok');
    const event = { status: 'confirmed' as const, summary: 's', description: '', start: { date: '2026-12-10' }, end: { date: '2026-12-11' }, extendedProperties: { private: { yanotaId: 'm' } } };
    await expect(api.updateEvent('c', 'e', event)).rejects.toBeInstanceOf(GoogleNotFoundError);
    await expect(api.deleteEvent('c', 'e')).resolves.toBeUndefined();
    status = 410;
    await expect(api.deleteEvent('c', 'e')).resolves.toBeUndefined();
    status = 500;
    await expect(api.deleteEvent('c', 'e')).rejects.toThrow('Google API 500');
  });

  it('revokes a token at Google', async () => {
    const calls = mockFetch(() => new Response(null, { status: 200 }));
    await revokeGoogleToken('tok');
    expect(calls[0].url.toString()).toBe('https://oauth2.googleapis.com/revoke');
    expect(calls[0].init.method).toBe('POST');
    expect(String(calls[0].init.body)).toBe('token=tok');
  });
});
