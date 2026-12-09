/**
 * Dropbox adapter over the HTTP API (no SDK), using an "App folder" app:
 * the storage root is /Apps/<app name>/ in the user's Dropbox.
 *
 * Auth: OAuth 2 authorization-code flow with PKCE (no client secret, safe in a browser),
 * offline access → refresh token.
 */
import { AuthError, ConflictError, type ChangeSet, type RemoteEntry, type RemoteStorage } from './types';

const API = 'https://api.dropboxapi.com';
const CONTENT = 'https://content.dropboxapi.com';

export interface DropboxTokens {
  accessToken: string;
  refreshToken: string;
  /** epoch ms */
  expiresAt: number;
}

export interface TokenStore {
  load(): DropboxTokens | null;
  save(t: DropboxTokens | null): void;
}

/** Dropbox-API-Arg must be ASCII: escape everything else as \uXXXX. */
function apiArg(obj: unknown): string {
  return JSON.stringify(obj).replace(/[\u007f-￿]/g, (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));
}

const stripSlash = (p: string) => p.replace(/^\/+/, '');

function base64url(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

// ---------------------------------------------------------------- OAuth (PKCE)

const VERIFIER_KEY = 'yanota.dropbox.pkce';

export async function startDropboxAuth(appKey: string, redirectUri: string): Promise<void> {
  const verifier = base64url(crypto.getRandomValues(new Uint8Array(48)));
  const state = base64url(crypto.getRandomValues(new Uint8Array(16)));
  const challenge = base64url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))));
  sessionStorage.setItem(VERIFIER_KEY, JSON.stringify({ verifier, state }));
  const url = new URL('https://www.dropbox.com/oauth2/authorize');
  url.search = new URLSearchParams({
    client_id: appKey,
    response_type: 'code',
    code_challenge: challenge,
    code_challenge_method: 'S256',
    redirect_uri: redirectUri,
    token_access_type: 'offline',
    state,
  }).toString();
  window.location.assign(url.toString());
}

export async function finishDropboxAuth(
  appKey: string,
  redirectUri: string,
  params: URLSearchParams,
): Promise<DropboxTokens> {
  const saved = JSON.parse(sessionStorage.getItem(VERIFIER_KEY) ?? 'null') as { verifier: string; state: string } | null;
  sessionStorage.removeItem(VERIFIER_KEY);
  if (params.get('error')) throw new AuthError(params.get('error_description') ?? params.get('error')!);
  const code = params.get('code');
  if (!saved || !code || params.get('state') !== saved.state) throw new AuthError('Invalid OAuth callback (state mismatch)');
  const res = await fetch(`${API}/oauth2/token`, {
    method: 'POST',
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      client_id: appKey,
      code_verifier: saved.verifier,
      redirect_uri: redirectUri,
    }),
  });
  if (!res.ok) throw new AuthError(`Token exchange failed: ${await res.text()}`);
  const j = await res.json();
  return { accessToken: j.access_token, refreshToken: j.refresh_token, expiresAt: Date.now() + j.expires_in * 1000 };
}

// ---------------------------------------------------------------- adapter

export class DropboxStorage implements RemoteStorage {
  readonly kind = 'dropbox';

  constructor(
    private appKey: string,
    private tokens: TokenStore,
  ) {}

  private async accessToken(forceRefresh = false): Promise<string> {
    const t = this.tokens.load();
    if (!t) throw new AuthError();
    if (!forceRefresh && t.expiresAt - 60_000 > Date.now()) return t.accessToken;
    const res = await fetch(`${API}/oauth2/token`, {
      method: 'POST',
      body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: t.refreshToken, client_id: this.appKey }),
    });
    if (!res.ok) {
      if (res.status === 400 || res.status === 401) this.tokens.save(null);
      throw new AuthError(`Token refresh failed: ${res.status}`);
    }
    const j = await res.json();
    const next = { ...t, accessToken: j.access_token, expiresAt: Date.now() + j.expires_in * 1000 };
    this.tokens.save(next);
    return next.accessToken;
  }

  /** fetch with auth, one refresh-and-retry on 401, and backoff on 429. */
  private async call(
    url: string,
    init: RequestInit & { headers?: Record<string, string> },
    opts: { refreshed?: boolean; attempt?: number } = {},
  ): Promise<Response> {
    const { refreshed = false, attempt = 0 } = opts;
    const token = await this.accessToken(refreshed);
    const res = await fetch(url, { ...init, headers: { ...init.headers, Authorization: `Bearer ${token}` } });
    if (res.status === 401 && !refreshed) return this.call(url, init, { refreshed: true, attempt });
    if (res.status === 429 && attempt < 3) {
      const wait = Number(res.headers.get('Retry-After') ?? '2') * 1000;
      await new Promise((r) => setTimeout(r, wait));
      return this.call(url, init, { refreshed, attempt: attempt + 1 });
    }
    return res;
  }

  private async rpc<T>(endpoint: string, body: unknown): Promise<T> {
    const res = await this.call(`${API}/2/${endpoint}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (res.status === 401) throw new AuthError();
    if (!res.ok) throw new DropboxApiError(endpoint, res.status, await res.text());
    return res.json() as Promise<T>;
  }

  /** The app key and the account: each App-folder app has its own folder in the account. */
  async accountId(): Promise<string> {
    const { account_id } = await this.rpc<{ account_id: string }>('users/get_current_account', null);
    return `${this.appKey}:${account_id}`;
  }

  /** Revoke the current access token (and with it the refresh token's grant) at Dropbox. */
  async revoke(): Promise<void> {
    await this.rpc('auth/token/revoke', null);
  }

  async list(cursor?: string): Promise<ChangeSet> {
    type Entry = { '.tag': 'file' | 'folder' | 'deleted'; path_display?: string; path_lower?: string; rev?: string };
    type Page = { entries: Entry[]; cursor: string; has_more: boolean };
    const changed: RemoteEntry[] = [];
    const deleted: string[] = [];
    let reset = cursor === undefined;
    let page: Page;
    try {
      page = cursor
        ? await this.rpc<Page>('files/list_folder/continue', { cursor })
        : await this.rpc<Page>('files/list_folder', { path: '', recursive: true, include_deleted: false });
    } catch (e) {
      // Expired/invalid cursor → start over with a full listing.
      if (cursor && e instanceof DropboxApiError && e.status === 409 && e.body.includes('reset')) {
        return this.list(undefined);
      }
      if (e instanceof DropboxApiError && e.status === 409 && e.body.includes('not_found')) {
        // Empty app folder that has never been written to.
        const { cursor: c } = await this.rpc<{ cursor: string }>('files/list_folder/get_latest_cursor', { path: '', recursive: true }).catch(() => ({ cursor: '' }));
        return { changed, deleted, cursor: c, reset: true };
      }
      throw e;
    }
    for (;;) {
      for (const e of page.entries) {
        const p = stripSlash(e.path_display ?? e.path_lower ?? '');
        // A deleted entry does not say whether it was a file or a folder; a deleted folder is one entry.
        if (e['.tag'] === 'deleted') deleted.push(p);
        else if (e['.tag'] === 'file' && p.toLowerCase().endsWith('.md')) changed.push({ path: p, rev: e.rev! });
      }
      if (!page.has_more) break;
      page = await this.rpc<Page>('files/list_folder/continue', { cursor: page.cursor });
    }
    return { changed, deleted, cursor: page.cursor, reset };
  }

  async read(path: string) {
    const res = await this.call(`${CONTENT}/2/files/download`, {
      method: 'POST',
      headers: { 'Dropbox-API-Arg': apiArg({ path: '/' + stripSlash(path) }) },
    });
    if (res.status === 401) throw new AuthError();
    if (!res.ok) throw new DropboxApiError('files/download', res.status, await res.text());
    const meta = JSON.parse(res.headers.get('Dropbox-API-Result') ?? '{}') as { rev: string };
    return { content: await res.text(), rev: meta.rev };
  }

  async write(path: string, content: string, expectedRev: string | null) {
    const mode = expectedRev ? { '.tag': 'update', update: expectedRev } : { '.tag': 'add' };
    const res = await this.call(`${CONTENT}/2/files/upload`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/octet-stream',
        'Dropbox-API-Arg': apiArg({ path: '/' + stripSlash(path), mode, autorename: false, mute: true }),
      },
      body: new TextEncoder().encode(content),
    });
    if (res.status === 401) throw new AuthError();
    if (res.status === 409) {
      const body = await res.text();
      if (body.includes('conflict')) throw new ConflictError(path);
      throw new DropboxApiError('files/upload', res.status, body);
    }
    if (!res.ok) throw new DropboxApiError('files/upload', res.status, await res.text());
    const j = (await res.json()) as { rev: string };
    return { rev: j.rev };
  }

  async remove(path: string, expectedRev?: string) {
    try {
      await this.rpc('files/delete_v2', { path: '/' + stripSlash(path), ...(expectedRev ? { parent_rev: expectedRev } : {}) });
    } catch (e) {
      if (e instanceof DropboxApiError && e.status === 409) {
        if (e.body.includes('not_found')) return;
        // The API spec does not name the parent_rev mismatch error, so with a revision any other 409
        // counts as a conflict: the caller pulls and the remote version wins, instead of the error
        // stopping the rest of the push.
        if (expectedRev || e.body.includes('conflict')) throw new ConflictError(path);
      }
      throw e;
    }
  }
}

export class DropboxApiError extends Error {
  constructor(
    public endpoint: string,
    public status: number,
    public body: string,
  ) {
    super(`Dropbox ${endpoint} failed (${status}): ${body.slice(0, 200)}`);
    this.name = 'DropboxApiError';
  }
}
