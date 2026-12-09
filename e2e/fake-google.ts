/**
 * In-memory fake of Google's sign-in page and the APIs yanota calls, plugged into browser contexts
 * with Playwright request interception. The sign-in "page" redirects straight back with a token
 * for the hinted account, or for the next one in `choose` (the account picker).
 */
import type { BrowserContext, Route } from '@playwright/test';

const SCOPE = 'openid email https://www.googleapis.com/auth/calendar.calendarlist.readonly https://www.googleapis.com/auth/calendar.events';

export class FakeGoogle {
  /** Accounts the user picks, in order, when sign-in asks which account to use. */
  choose: string[] = [];
  /** Tokens revoked through the API. */
  revoked: string[] = [];
  /** Sign-in requests, as their query parameters. */
  signIns: Record<string, string>[] = [];
  /** Calendar events by id. */
  events = new Map<string, { account: string; calendar: string; event: { summary: string; start: Record<string, string> } }>();
  private nextEvent = 0;

  /** The events as `account/calendar: title`, sorted. */
  eventList(): string[] {
    return [...this.events.values()].map((e) => `${e.account}/${e.calendar}: ${e.event.summary}`).sort();
  }

  calendars = (email: string) => [
    { id: email, summary: email, primary: true },
    { id: `team-${email}`, summary: email.endsWith('gmail.com') ? 'Family' : 'Team' },
  ];

  async attach(ctx: BrowserContext) {
    await ctx.route('https://accounts.google.com/o/oauth2/v2/auth**', (r) => this.signIn(r));
    await ctx.route('https://openidconnect.googleapis.com/**', (r) => this.api(r));
    await ctx.route('https://www.googleapis.com/**', (r) => this.api(r));
    await ctx.route('https://oauth2.googleapis.com/**', (r) => this.api(r));
    await ctx.addInitScript(() => localStorage.setItem('yanota.google.clientId', 'test-client.apps.googleusercontent.com'));
  }

  private signIn(route: Route) {
    const q = Object.fromEntries(new URL(route.request().url()).searchParams);
    this.signIns.push(q);
    const email = q.login_hint ?? this.choose.shift();
    if (!email) throw new Error('FakeGoogle: no account to choose');
    const fragment = new URLSearchParams({ access_token: `tok-${email}`, token_type: 'Bearer', expires_in: '3599', scope: SCOPE, state: q.state });
    return route.fulfill({ status: 302, headers: { Location: `${q.redirect_uri}#${fragment}` } });
  }

  private async api(route: Route) {
    const req = route.request();
    const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS' };
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    const url = new URL(req.url());
    const json = (body: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body), headers: cors });
    if (url.href === 'https://oauth2.googleapis.com/revoke') {
      this.revoked.push(new URLSearchParams(req.postData() ?? '').get('token')!);
      return json({});
    }
    const email = (req.headers().authorization ?? '').replace(/^Bearer tok-/, '');
    if (!email.includes('@')) return json({ error: 'invalid_token' }, 401);
    if (url.pathname === '/v1/userinfo') return json({ sub: email, email, email_verified: true });
    if (url.pathname === '/calendar/v3/users/me/calendarList') return json({ items: this.calendars(email) });
    const ev = /^\/calendar\/v3\/calendars\/([^/]+)\/events(?:\/([^/]+))?$/.exec(url.pathname);
    if (ev) {
      const calendar = decodeURIComponent(ev[1]);
      const id = ev[2] && decodeURIComponent(ev[2]);
      if (req.method() === 'POST') {
        const event = JSON.parse(req.postData() ?? '{}');
        const eventId: string = event.id ?? `ev${++this.nextEvent}`;
        if (this.events.has(eventId)) return json({ error: 'duplicate' }, 409);
        this.events.set(eventId, { account: email, calendar, event });
        return json({ id: eventId });
      }
      const found = id ? this.events.get(id) : undefined;
      if (!found || found.account !== email || found.calendar !== calendar) return json({ error: 'not found' }, 404);
      if (req.method() === 'PUT') {
        found.event = JSON.parse(req.postData() ?? '{}');
        return json({ id });
      }
      if (req.method() === 'DELETE') {
        this.events.delete(id!);
        return route.fulfill({ status: 204, headers: cors });
      }
    }
    return json({ error: 'not found' }, 404);
  }
}
