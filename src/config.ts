/**
 * yanota's own Dropbox app (App folder access, PKCE: no secret). An app key identifies the
 * application, not a user, so it is public: every user connects their own Dropbox through it.
 * Someone deploying their own copy at another address registers their own app and sets
 * VITE_DROPBOX_APP_KEY at build time.
 */
export const BUILTIN_DROPBOX_APP_KEY = 'z41fd3pf535dm4p';

/**
 * yanota's Google OAuth client ("Web application" type, no secret used). A client ID is public;
 * copies deployed at another address register their own and set VITE_GOOGLE_CLIENT_ID.
 * Empty until yanota's own client is registered.
 */
export const BUILTIN_GOOGLE_CLIENT_ID = '';

/** Where yanota's source code is published (GPL-3.0-or-later). */
export const SOURCE_URL = 'https://github.com/drosado/yanota';

/** Link to the source of this build: the exact commit when built by CI (GITHUB_SHA), else the repository. */
export function sourceUrl(revision: string = __SOURCE_REVISION__): string {
  return /^[0-9a-f]{7,40}$/.test(revision) ? `${SOURCE_URL}/tree/${revision}` : SOURCE_URL;
}
