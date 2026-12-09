import { createHash } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AuthError } from '../../core/storage/types';
import { finishDropboxLogin, startDropboxLogin } from '../dropboxLogin';

afterEach(() => vi.unstubAllGlobals());

describe('Dropbox login without a redirect', () => {
  it('asks for an offline code with a PKCE challenge and no redirect URI', async () => {
    const login = await startDropboxLogin('app-key');
    const url = new URL(login.url);
    expect(url.origin + url.pathname).toBe('https://www.dropbox.com/oauth2/authorize');
    expect(Object.fromEntries(url.searchParams)).toEqual({
      client_id: 'app-key',
      response_type: 'code',
      code_challenge: createHash('sha256').update(login.verifier).digest('base64url'),
      code_challenge_method: 'S256',
      token_access_type: 'offline',
    });
    expect(login.verifier).toMatch(/^[A-Za-z0-9_-]{64}$/);
  });

  it('exchanges the pasted code with the verifier', async () => {
    const fetch = vi.fn(async () => Response.json({ access_token: 'at', refresh_token: 'rt', expires_in: 14400 }));
    vi.stubGlobal('fetch', fetch);
    const tokens = await finishDropboxLogin('app-key', { url: '', verifier: 'v' }, '  the-code \n', 1000);
    expect(tokens).toEqual({ accessToken: 'at', refreshToken: 'rt', expiresAt: 1000 + 14400 * 1000 });
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.dropboxapi.com/oauth2/token');
    expect(Object.fromEntries(init.body as URLSearchParams)).toEqual({ grant_type: 'authorization_code', code: 'the-code', client_id: 'app-key', code_verifier: 'v' });
  });

  it('reports a rejected code as an AuthError', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('invalid_grant', { status: 400 })));
    await expect(finishDropboxLogin('k', { url: '', verifier: 'v' }, 'bad')).rejects.toThrow(AuthError);
  });
});
