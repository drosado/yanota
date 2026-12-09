import { afterEach, describe, expect, it, vi } from 'vitest';
import { DropboxApiError, DropboxStorage, finishDropboxAuth, startDropboxAuth, type DropboxTokens } from '../storage/dropbox';
import { AuthError, ConflictError } from '../storage/types';

function tokens(t: DropboxTokens | null = { accessToken: 'AT', refreshToken: 'RT', expiresAt: Date.now() + 3600_000 }) {
  let cur = t;
  return { load: () => cur, save: (n: DropboxTokens | null) => void (cur = n) };
}

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } });

afterEach(() => vi.unstubAllGlobals());

describe('DropboxStorage', () => {
  it('lists .md files across pages, stripping the leading slash', async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(
        json({
          entries: [
            { '.tag': 'folder', path_display: '/tasks' },
            { '.tag': 'file', path_display: '/tasks/A.md', rev: 'r1' },
            { '.tag': 'file', path_display: '/tasks/image.png', rev: 'r2' },
          ],
          cursor: 'c1',
          has_more: true,
        }),
      )
      .mockResolvedValueOnce(json({ entries: [{ '.tag': 'deleted', path_lower: '/notes/b.md' }], cursor: 'c2', has_more: false }));
    vi.stubGlobal('fetch', fetch);
    const cs = await new DropboxStorage('key', tokens()).list();
    expect(cs).toEqual({ changed: [{ path: 'tasks/A.md', rev: 'r1' }], deleted: ['notes/b.md'], cursor: 'c2', reset: true });
    expect(fetch.mock.calls[0][0]).toBe('https://api.dropboxapi.com/2/files/list_folder');
    expect(fetch.mock.calls[0][1].headers.Authorization).toBe('Bearer AT');
  });

  it('uploads with update mode and maps rev conflicts to ConflictError', async () => {
    const fetch = vi.fn().mockResolvedValueOnce(json({ rev: 'r2' })).mockResolvedValueOnce(json({ error_summary: 'path/conflict/file/..' }, 409));
    vi.stubGlobal('fetch', fetch);
    const s = new DropboxStorage('key', tokens());
    expect(await s.write('notes/ä.md', 'x', 'r1')).toEqual({ rev: 'r2' });
    const arg = fetch.mock.calls[0][1].headers['Dropbox-API-Arg'] as string;
    expect(arg).toContain('"update":"r1"');
    expect(arg).toContain('\\u00e4'); // header is ASCII-only
    await expect(s.write('notes/x.md', 'x', null)).rejects.toBeInstanceOf(ConflictError);
    expect(fetch.mock.calls[1][1].headers['Dropbox-API-Arg']).toContain('"mode":{".tag":"add"}');
  });

  it('refreshes an expired access token before calling the API', async () => {
    const store = tokens({ accessToken: 'OLD', refreshToken: 'RT', expiresAt: Date.now() - 1000 });
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(json({ access_token: 'NEW', expires_in: 14400 }))
      .mockResolvedValueOnce(json({}));
    vi.stubGlobal('fetch', fetch);
    await new DropboxStorage('key', store).remove('notes/x.md');
    expect(fetch.mock.calls[0][0]).toBe('https://api.dropboxapi.com/oauth2/token');
    expect(fetch.mock.calls[1][1].headers.Authorization).toBe('Bearer NEW');
    expect(store.load()?.accessToken).toBe('NEW');
  });
});

// ------------------------------------------------------------------ more adapter behaviour

const text = (body: string, status = 200, headers: Record<string, string> = {}) => new Response(body, { status, headers });
const s = (t = tokens()) => new DropboxStorage('key', t);

describe('DropboxStorage errors and retries', () => {
  it('throws AuthError when not connected', async () => {
    vi.stubGlobal('fetch', vi.fn());
    await expect(new DropboxStorage('key', tokens(null)).list()).rejects.toBeInstanceOf(AuthError);
  });

  it('on 401 refreshes the token once and retries', async () => {
    const store = tokens();
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(text('expired', 401))
      .mockResolvedValueOnce(json({ access_token: 'NEW', expires_in: 100 }))
      .mockResolvedValueOnce(json({ entries: [], cursor: 'c', has_more: false }));
    vi.stubGlobal('fetch', fetch);
    await s(store).list();
    expect(fetch.mock.calls[2][1].headers.Authorization).toBe('Bearer NEW');
  });

  it('gives up with AuthError if still 401 after refreshing', async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(text('', 401))
      .mockResolvedValueOnce(json({ access_token: 'NEW', expires_in: 100 }))
      .mockResolvedValueOnce(text('', 401));
    vi.stubGlobal('fetch', fetch);
    await expect(s().list()).rejects.toBeInstanceOf(AuthError);
  });

  it('a rejected refresh token disconnects (clears tokens)', async () => {
    const store = tokens({ accessToken: 'A', refreshToken: 'R', expiresAt: 0 });
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(text('invalid_grant', 400)));
    await expect(s(store).list()).rejects.toBeInstanceOf(AuthError);
    expect(store.load()).toBeNull();
  });

  it('a refresh failing for other reasons (5xx) keeps the tokens', async () => {
    const store = tokens({ accessToken: 'A', refreshToken: 'R', expiresAt: 0 });
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(text('', 503)));
    await expect(s(store).list()).rejects.toBeInstanceOf(AuthError);
    expect(store.load()).not.toBeNull();
  });

  it('backs off on 429 using Retry-After', async () => {
    vi.useFakeTimers();
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(text('', 429, { 'Retry-After': '3' }))
      .mockResolvedValueOnce(json({ entries: [], cursor: 'c', has_more: false }));
    vi.stubGlobal('fetch', fetch);
    const p = s().list();
    await vi.advanceTimersByTimeAsync(2999);
    expect(fetch).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    await p;
    expect(fetch).toHaveBeenCalledTimes(2);
    vi.useRealTimers();
  });

  it('stops retrying 429 after 3 attempts', async () => {
    vi.useFakeTimers();
    const fetch = vi.fn().mockImplementation(async () => text('slow down', 429, { 'Retry-After': '0' }));
    vi.stubGlobal('fetch', fetch);
    const p = s().list().catch((e) => e);
    await vi.runAllTimersAsync();
    expect(await p).toBeInstanceOf(DropboxApiError);
    expect(fetch).toHaveBeenCalledTimes(4);
    vi.useRealTimers();
  });
});

describe('DropboxStorage.list', () => {
  it('continues from a cursor (incremental, not a reset)', async () => {
    const fetch = vi.fn().mockResolvedValueOnce(json({ entries: [], cursor: 'c2', has_more: false }));
    vi.stubGlobal('fetch', fetch);
    expect(await s().list('c1')).toEqual({ changed: [], deleted: [], cursor: 'c2', reset: false });
    expect(fetch.mock.calls[0][0]).toMatch(/list_folder\/continue$/);
    expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual({ cursor: 'c1' });
  });

  it('falls back to a full listing when the cursor has expired', async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(json({ error_summary: 'reset/..' }, 409))
      .mockResolvedValueOnce(json({ entries: [{ '.tag': 'file', path_display: '/a.md', rev: 'r' }], cursor: 'c', has_more: false }));
    vi.stubGlobal('fetch', fetch);
    expect(await s().list('old')).toMatchObject({ reset: true, changed: [{ path: 'a.md', rev: 'r' }] });
  });

  it('treats a missing app folder as empty', async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(json({ error_summary: 'path/not_found/' }, 409))
      .mockResolvedValueOnce(json({ cursor: 'latest' }));
    vi.stubGlobal('fetch', fetch);
    expect(await s().list()).toEqual({ changed: [], deleted: [], cursor: 'latest', reset: true });
  });

  it('a missing app folder whose latest cursor cannot be read lists empty, to start over next time', async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(json({ error_summary: 'path/not_found/' }, 409))
      .mockResolvedValueOnce(json({ error_summary: 'other' }, 500));
    vi.stubGlobal('fetch', fetch);
    expect(await s().list()).toEqual({ changed: [], deleted: [], cursor: '', reset: true });
  });

  it('ignores files that are not Markdown, case-insensitively accepts .MD; reports every deletion', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValueOnce(
        json({
          entries: [
            { '.tag': 'file', path_display: '/A.MD', rev: '1' },
            { '.tag': 'file', path_display: '/notes.md.bak', rev: '2' },
            { '.tag': 'deleted', path_lower: '/pic.png' },
            // A deleted folder is reported as one entry, without its files.
            { '.tag': 'deleted', path_lower: '/notes' },
          ],
          cursor: 'c',
          has_more: false,
        }),
      ),
    );
    expect(await s().list()).toMatchObject({ changed: [{ path: 'A.MD', rev: '1' }], deleted: ['pic.png', 'notes'] });
  });

  it('propagates other API errors', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(text('boom', 500)));
    await expect(s().list()).rejects.toMatchObject({ name: 'DropboxApiError', status: 500 });
  });
});

describe('DropboxStorage read/write/remove', () => {
  it('reads content and rev', async () => {
    const fetch = vi.fn().mockResolvedValueOnce(text('# hi', 200, { 'Dropbox-API-Result': JSON.stringify({ rev: 'r7' }) }));
    vi.stubGlobal('fetch', fetch);
    expect(await s().read('notes/a.md')).toEqual({ content: '# hi', rev: 'r7' });
    expect(JSON.parse(fetch.mock.calls[0][1].headers['Dropbox-API-Arg'])).toEqual({ path: '/notes/a.md' });
  });

  it('read errors', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(text('nf', 409)));
    await expect(s().read('x.md')).rejects.toBeInstanceOf(DropboxApiError);
  });

  it('write maps non-conflict 409s and other failures to DropboxApiError', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(text('path/insufficient_space', 409)).mockResolvedValueOnce(text('', 500)));
    await expect(s().write('a.md', 'x', null)).rejects.toBeInstanceOf(DropboxApiError);
    await expect(s().write('a.md', 'x', null)).rejects.toBeInstanceOf(DropboxApiError);
  });

  it('remove ignores not_found, throws otherwise', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(text('path_lookup/not_found/', 409)).mockResolvedValueOnce(text('too_many_write_operations', 409)));
    await expect(s().remove('a.md')).resolves.toBeUndefined();
    await expect(s().remove('a.md')).rejects.toBeInstanceOf(DropboxApiError);
  });
});

describe('Dropbox OAuth (PKCE)', () => {
  function browser() {
    const store = new Map<string, string>();
    const assign = vi.fn();
    vi.stubGlobal('sessionStorage', {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    });
    vi.stubGlobal('window', { location: { assign } });
    return { store, assign };
  }

  it('redirects to Dropbox with an S256 challenge of the stored verifier', async () => {
    const { store, assign } = browser();
    await startDropboxAuth('APPKEY', 'http://localhost:5173/auth/dropbox');
    const url = new URL(assign.mock.calls[0][0]);
    const saved = JSON.parse(store.get('yanota.dropbox.pkce')!);
    expect(url.origin + url.pathname).toBe('https://www.dropbox.com/oauth2/authorize');
    expect(Object.fromEntries(url.searchParams)).toMatchObject({
      client_id: 'APPKEY',
      response_type: 'code',
      code_challenge_method: 'S256',
      token_access_type: 'offline',
      redirect_uri: 'http://localhost:5173/auth/dropbox',
      state: saved.state,
    });
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(saved.verifier)));
    const expected = btoa(String.fromCharCode(...digest)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    expect(url.searchParams.get('code_challenge')).toBe(expected);
  });

  it('exchanges the code using the stored verifier', async () => {
    const { store } = browser();
    store.set('yanota.dropbox.pkce', JSON.stringify({ verifier: 'V', state: 'S' }));
    const fetch = vi.fn().mockResolvedValueOnce(json({ access_token: 'A', refresh_token: 'R', expires_in: 100 }));
    vi.stubGlobal('fetch', fetch);
    const t = await finishDropboxAuth('K', 'http://cb', new URLSearchParams('code=C&state=S'));
    expect(t).toMatchObject({ accessToken: 'A', refreshToken: 'R' });
    expect(Object.fromEntries(fetch.mock.calls[0][1].body)).toEqual({
      grant_type: 'authorization_code',
      code: 'C',
      client_id: 'K',
      code_verifier: 'V',
      redirect_uri: 'http://cb',
    });
    expect(store.has('yanota.dropbox.pkce')).toBe(false); // single use
  });

  it('rejects a state mismatch, a missing verifier, a denied consent and a failed exchange', async () => {
    const { store } = browser();
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(text('bad', 400)));
    const run = (q: string) => {
      store.set('yanota.dropbox.pkce', JSON.stringify({ verifier: 'V', state: 'S' }));
      return finishDropboxAuth('K', 'cb', new URLSearchParams(q));
    };
    await expect(run('code=C&state=WRONG')).rejects.toThrow(/state mismatch/);
    await expect(run('error=access_denied&error_description=User+said+no')).rejects.toThrow('User said no');
    await expect(run('code=C&state=S')).rejects.toThrow(/Token exchange failed/);
    store.clear();
    await expect(finishDropboxAuth('K', 'cb', new URLSearchParams('code=C&state=S'))).rejects.toBeInstanceOf(AuthError);
  });
});

describe('DropboxStorage.remove with an expected revision', () => {
  it('sends parent_rev and maps a conflict to ConflictError', async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(json({}))
      .mockResolvedValueOnce(text('{"error_summary": "path_write/conflict/file/.."}', 409));
    vi.stubGlobal('fetch', fetch);
    await s().remove('daily/2026-11-27.md', 'r9');
    expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual({ path: '/daily/2026-11-27.md', parent_rev: 'r9' });
    await expect(s().remove('daily/2026-11-27.md', 'r9')).rejects.toBeInstanceOf(ConflictError);
  });

  it('without an expected revision, sends no parent_rev', async () => {
    const fetch = vi.fn().mockResolvedValueOnce(json({}));
    vi.stubGlobal('fetch', fetch);
    await s().remove('a.md');
    expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual({ path: '/a.md' });
  });
});

describe('DropboxStorage.remove error mapping', () => {
  it('with a revision, any 409 except not_found is a conflict (the mismatch error is not specified)', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(text('{"error_summary": "path_lookup/restricted_content/"}', 409)));
    await expect(s().remove('a.md', 'r1')).rejects.toBeInstanceOf(ConflictError);
  });

  it('without a revision, other 409s stay API errors', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(text('{"error_summary": "path_lookup/restricted_content/"}', 409)));
    await expect(s().remove('a.md')).rejects.toBeInstanceOf(DropboxApiError);
  });
});

describe('DropboxStorage account and revocation', () => {
  it('accountId reads the current account', async () => {
    const fetch = vi.fn().mockResolvedValueOnce(json({ account_id: 'dbid:AAA', name: {} }));
    vi.stubGlobal('fetch', fetch);
    expect(await s().accountId()).toBe('key:dbid:AAA');
    expect(fetch.mock.calls[0][0]).toBe('https://api.dropboxapi.com/2/users/get_current_account');
    expect(fetch.mock.calls[0][1].body).toBe('null');
  });

  it('accountId differs per app key: each App-folder app has its own folder (regression: switching apps deleted local notes)', async () => {
    vi.stubGlobal('fetch', vi.fn().mockImplementation(async () => json({ account_id: 'dbid:AAA', name: {} })));
    expect(await new DropboxStorage('other', tokens()).accountId()).not.toBe(await s().accountId());
  });

  it('revoke calls the token revocation endpoint', async () => {
    const fetch = vi.fn().mockResolvedValueOnce(json(null));
    vi.stubGlobal('fetch', fetch);
    await s().revoke();
    expect(fetch.mock.calls[0][0]).toBe('https://api.dropboxapi.com/2/auth/token/revoke');
    expect(fetch.mock.calls[0][1].headers.Authorization).toBe('Bearer AT');
  });
});
