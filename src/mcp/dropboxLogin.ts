/**
 * Dropbox sign-in for a command-line program: OAuth 2 with PKCE and no redirect URI, so Dropbox
 * shows the authorization code and the user pastes it back.
 */
import { AuthError } from '../core/storage/types';
import type { DropboxTokens } from '../core/storage/dropbox';

function base64url(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString('base64url');
}

export interface DropboxLogin {
  /** The page where the user allows access and is shown the code. */
  url: string;
  verifier: string;
}

export async function startDropboxLogin(appKey: string): Promise<DropboxLogin> {
  const verifier = base64url(crypto.getRandomValues(new Uint8Array(48)));
  const challenge = base64url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))));
  const url = new URL('https://www.dropbox.com/oauth2/authorize');
  url.search = new URLSearchParams({
    client_id: appKey,
    response_type: 'code',
    code_challenge: challenge,
    code_challenge_method: 'S256',
    token_access_type: 'offline',
  }).toString();
  return { url: url.toString(), verifier };
}

/** @throws AuthError when Dropbox rejects the code. */
export async function finishDropboxLogin(appKey: string, login: DropboxLogin, code: string, now = Date.now()): Promise<DropboxTokens> {
  const res = await fetch('https://api.dropboxapi.com/oauth2/token', {
    method: 'POST',
    body: new URLSearchParams({ grant_type: 'authorization_code', code: code.trim(), client_id: appKey, code_verifier: login.verifier }),
  });
  if (!res.ok) throw new AuthError(`Dropbox did not accept the code: ${await res.text()}`);
  const j = (await res.json()) as { access_token: string; refresh_token: string; expires_in: number };
  return { accessToken: j.access_token, refreshToken: j.refresh_token, expiresAt: now + j.expires_in * 1000 };
}
