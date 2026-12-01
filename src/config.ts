/**
 * yanota's own Dropbox app (App folder access, PKCE: no secret). An app key identifies the
 * application, not a user, so it is public: every user connects their own Dropbox through it.
 * Someone deploying their own copy at another address registers their own app and sets
 * VITE_DROPBOX_APP_KEY at build time.
 */
export const BUILTIN_DROPBOX_APP_KEY = 'z41fd3pf535dm4p';

/** Where yanota's source code is published (GPL-3.0-or-later). */
export const SOURCE_URL = 'https://github.com/drosado/yanota';
