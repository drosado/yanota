/**
 * In-memory fake of the Dropbox HTTP endpoints yanota uses, plugged into browser contexts
 * with Playwright request interception. Several contexts sharing one FakeDropbox behave
 * like several devices syncing through the same account.
 */
import type { BrowserContext, Route } from '@playwright/test';

interface File {
  content: string;
  rev: string;
}

export class FakeDropbox {
  files = new Map<string, File>(); // key: lower-cased path with leading slash
  private log: { seq: number; key: string }[] = [];
  private seq = 0;
  requests: string[] = [];
  /** Paths deleted through the API, in order. */
  deletes: string[] = [];
  /** Number of token revocations received. */
  revoked = 0;

  constructor(readonly accountId = 'dbid:test-account') {}

  private display = new Map<string, string>();

  private touch(key: string) {
    this.log.push({ seq: ++this.seq, key });
  }

  private entry(key: string) {
    const f = this.files.get(key);
    return f
      ? { '.tag': 'file', path_display: this.display.get(key), path_lower: key, rev: f.rev }
      : { '.tag': 'deleted', path_lower: key };
  }

  /** Simulate an edit made with another app (e.g. a text editor on a synced folder). */
  put(path: string, content: string) {
    const key = path.toLowerCase();
    this.display.set(key, path);
    this.files.set(key, { content, rev: `rev${this.seq + 1}` });
    this.touch(key);
  }

  async attach(ctx: BrowserContext) {
    await ctx.route('https://api.dropboxapi.com/**', (r) => this.api(r));
    await ctx.route('https://content.dropboxapi.com/**', (r) => this.content(r));
    await ctx.addInitScript(() => {
      localStorage.setItem('yanota.dropbox.appKey', 'test-app-key');
      localStorage.setItem(
        'yanota.dropbox.tokens',
        JSON.stringify({ accessToken: 'token', refreshToken: 'refresh', expiresAt: Date.now() + 3600_000 }),
      );
    });
  }

  private json(route: Route, body: unknown, status = 200) {
    return route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body), headers: { 'Access-Control-Allow-Origin': '*' } });
  }

  private async api(route: Route) {
    const req = route.request();
    if (req.method() === 'OPTIONS') return this.cors(route);
    const endpoint = new URL(req.url()).pathname;
    this.requests.push(endpoint);
    const body = endpoint === '/oauth2/token' ? {} : JSON.parse(req.postData() || '{}');
    switch (endpoint) {
      case '/oauth2/token':
        return this.json(route, { access_token: 'token', expires_in: 14400 });
      case '/2/users/get_current_account':
        return this.json(route, { account_id: this.accountId, name: { display_name: 'Test User' } });
      case '/2/auth/token/revoke':
        this.revoked++;
        return this.json(route, null);
      case '/2/files/list_folder':
        return this.json(route, { entries: [...this.files.keys()].map((k) => this.entry(k)), cursor: String(this.seq), has_more: false });
      case '/2/files/list_folder/continue': {
        const since = Number(body.cursor);
        const keys = [...new Set(this.log.filter((c) => c.seq > since).map((c) => c.key))];
        return this.json(route, { entries: keys.map((k) => this.entry(k)), cursor: String(this.seq), has_more: false });
      }
      case '/2/files/list_folder/get_latest_cursor':
        return this.json(route, { cursor: String(this.seq) });
      case '/2/files/delete_v2': {
        const key = String(body.path).toLowerCase();
        const cur = this.files.get(key);
        if (!cur) return this.json(route, { error_summary: 'path_lookup/not_found/' }, 409);
        if (body.parent_rev && body.parent_rev !== cur.rev) return this.json(route, { error_summary: 'path_write/conflict/file/' }, 409);
        this.files.delete(key);
        this.deletes.push(key);
        this.touch(key);
        return this.json(route, { metadata: {} });
      }
      default:
        return this.json(route, { error_summary: `unknown endpoint ${endpoint}` }, 400);
    }
  }

  private async content(route: Route) {
    const req = route.request();
    if (req.method() === 'OPTIONS') return this.cors(route);
    const endpoint = new URL(req.url()).pathname;
    this.requests.push(endpoint);
    const arg = JSON.parse(req.headers()['dropbox-api-arg']);
    const key = String(arg.path).toLowerCase();
    if (endpoint === '/2/files/download') {
      const f = this.files.get(key);
      if (!f) return this.json(route, { error_summary: 'path/not_found/' }, 409);
      return route.fulfill({
        status: 200,
        body: f.content,
        headers: {
          'Dropbox-API-Result': JSON.stringify({ rev: f.rev }),
          'Access-Control-Allow-Origin': '*',
          'Access-Control-Expose-Headers': 'Dropbox-API-Result',
        },
      });
    }
    if (endpoint === '/2/files/upload') {
      const cur = this.files.get(key);
      const mode = arg.mode;
      const ok = mode['.tag'] === 'add' ? !cur : mode['.tag'] === 'update' ? cur?.rev === mode.update : true;
      if (!ok) return this.json(route, { error_summary: 'path/conflict/file/' }, 409);
      this.put(arg.path, req.postDataBuffer()!.toString('utf8'));
      return this.json(route, { rev: this.files.get(key)!.rev });
    }
    return this.json(route, { error_summary: 'unknown' }, 400);
  }

  private cors(route: Route) {
    return route.fulfill({
      status: 200,
      headers: {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Headers': '*',
        'Access-Control-Allow-Methods': 'POST, OPTIONS',
      },
    });
  }
}
