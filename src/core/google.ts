/**
 * Google accounts over plain HTTP (no Google script): OAuth 2 sign-in for a browser app without a
 * client secret, and the few Calendar API calls yanota makes.
 *
 * Google issues such apps access tokens only (no refresh token, about an hour); a new token takes
 * another sign-in, which skips the prompts when the user is signed in and has consented.
 */
import { AuthError } from './storage/types';

export const GOOGLE_SCOPES = [
  'openid',
  'email',
  'https://www.googleapis.com/auth/calendar.calendarlist.readonly',
  'https://www.googleapis.com/auth/calendar.events',
];

export interface GoogleToken {
  accessToken: string;
  /** epoch ms */
  expiresAt: number;
}

export interface GoogleCalendar {
  id: string;
  name: string;
  primary: boolean;
}

/** The Google sign-in page for `GOOGLE_SCOPES`; it returns to `redirectUri` with the token in the URL fragment. */
export function googleAuthUrl(opts: { clientId: string; redirectUri: string; state: string; loginHint?: string }): string {
  const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  url.search = new URLSearchParams({
    client_id: opts.clientId,
    redirect_uri: opts.redirectUri,
    response_type: 'token',
    scope: GOOGLE_SCOPES.join(' '),
    include_granted_scopes: 'true',
    state: opts.state,
    // With a hint Google picks that account; without one it asks, so a second account can be added.
    ...(opts.loginHint ? { login_hint: opts.loginHint } : { prompt: 'select_account' }),
  }).toString();
  return url.toString();
}

/**
 * The token in the fragment Google redirected to (`#access_token=…&state=…`).
 * @throws AuthError when Google reports an error, the state does not match, or the token is missing.
 */
export function parseGoogleRedirect(fragment: string, expectedState: string, now = Date.now()): GoogleToken {
  const p = new URLSearchParams(fragment.replace(/^#/, ''));
  if (p.get('error')) throw new AuthError(`Google sign-in failed: ${p.get('error')}`);
  if (!expectedState || p.get('state') !== expectedState) throw new AuthError('Invalid Google sign-in response (state mismatch)');
  const accessToken = p.get('access_token');
  const expiresIn = Number(p.get('expires_in'));
  if (!accessToken || !(expiresIn > 0)) throw new AuthError('Invalid Google sign-in response (no token)');
  const granted = (p.get('scope') ?? '').split(' ');
  const missing = GOOGLE_SCOPES.filter((s) => s.startsWith('https://') && !granted.includes(s));
  if (missing.length) throw new AuthError('Google sign-in did not grant calendar access; tick every box on the consent screen');
  return { accessToken, expiresAt: now + expiresIn * 1000 };
}

/** A failed Google API call other than 401. */
export class GoogleHttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

/** Calls to Google's APIs with one access token. A 401 throws `AuthError` (token expired or revoked). */
export class GoogleApi {
  constructor(private token: string) {}

  protected async request<T>(url: string, init: RequestInit = {}): Promise<T> {
    const res = await fetch(url, { ...init, headers: { ...Object.fromEntries(new Headers(init.headers)), Authorization: `Bearer ${this.token}` } });
    if (res.status === 401) throw new AuthError('Google access expired; reconnect the account');
    if (!res.ok) throw new GoogleHttpError(res.status, `Google API ${res.status}: ${await res.text()}`);
    return res.status === 204 || res.headers.get('Content-Length') === '0' ? (undefined as T) : ((await res.json()) as T);
  }

  /** The signed-in account's email address. */
  async email(): Promise<string> {
    const j = await this.request<{ email?: string }>('https://openidconnect.googleapis.com/v1/userinfo');
    if (!j.email) throw new Error('Google did not return the account email');
    return j.email;
  }

  /** Calendars the account can add events to, primary first, then by name. */
  async calendars(): Promise<GoogleCalendar[]> {
    const out: GoogleCalendar[] = [];
    let pageToken: string | undefined;
    do {
      const url = new URL('https://www.googleapis.com/calendar/v3/users/me/calendarList');
      url.searchParams.set('minAccessRole', 'writer');
      if (pageToken) url.searchParams.set('pageToken', pageToken);
      const j = await this.request<{ items?: { id: string; summary?: string; summaryOverride?: string; primary?: boolean }[]; nextPageToken?: string }>(
        url.toString(),
      );
      for (const c of j.items ?? []) out.push({ id: c.id, name: c.summaryOverride || c.summary || c.id, primary: !!c.primary });
      pageToken = j.nextPageToken;
    } while (pageToken);
    return out.sort((a, b) => Number(b.primary) - Number(a.primary) || a.name.localeCompare(b.name));
  }
}

/** The parts of a Google Calendar event yanota writes. */
export interface GoogleEvent {
  /** Chosen by the client on insert: base32hex characters (0-9, a-v), 5 to 1024 of them. */
  id?: string;
  /** `confirmed` also restores an event Google keeps as cancelled after a delete. */
  status: 'confirmed';
  summary: string;
  description: string;
  location?: string;
  start: { date: string } | { dateTime: string; timeZone: string };
  end: { date: string } | { dateTime: string; timeZone: string };
  extendedProperties: { private: { yanotaId: string } };
}

/** The event no longer exists (deleted in Google Calendar, or the calendar is gone). */
export class GoogleNotFoundError extends Error {}

export class GoogleCalendarApi extends GoogleApi {
  private eventsUrl(calendar: string, id?: string) {
    return `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(calendar)}/events${id ? '/' + encodeURIComponent(id) : ''}`;
  }

  private async send<T>(url: string, method: string, body?: unknown): Promise<T> {
    try {
      return await this.request<T>(url, { method, ...(body ? { body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } } : {}) });
    } catch (e) {
      if (e instanceof GoogleHttpError && (e.status === 404 || e.status === 410)) throw new GoogleNotFoundError(e.message);
      throw e;
    }
  }

  /** Creates the event; returns its id. @throws GoogleHttpError 409 when `event.id` is taken in this calendar (also by a deleted event). */
  async insertEvent(calendar: string, event: GoogleEvent): Promise<string> {
    return (await this.send<{ id: string }>(this.eventsUrl(calendar), 'POST', event)).id;
  }

  /** Replaces the event. @throws GoogleNotFoundError when it no longer exists. */
  async updateEvent(calendar: string, id: string, event: GoogleEvent): Promise<void> {
    await this.send(this.eventsUrl(calendar, id), 'PUT', event);
  }

  /** Deletes the event; one that is already gone counts as deleted. */
  async deleteEvent(calendar: string, id: string): Promise<void> {
    try {
      await this.send(this.eventsUrl(calendar, id), 'DELETE');
    } catch (e) {
      if (!(e instanceof GoogleNotFoundError)) throw e;
    }
  }
}

/** Revokes a token at Google (best effort: an expired token is already useless). */
export async function revokeGoogleToken(token: string): Promise<void> {
  await fetch('https://oauth2.googleapis.com/revoke', { method: 'POST', body: new URLSearchParams({ token }) });
}
