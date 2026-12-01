import { describe, expect, it } from 'vitest';
import { appUrl, routeOf } from '../app';

describe('base path helpers', () => {
  it('routeOf strips the site base from a browser path', () => {
    expect(routeOf('/yanota/o/daily-2026-12-01', '/yanota/')).toBe('/o/daily-2026-12-01');
    expect(routeOf('/yanota/', '/yanota/')).toBe('/');
    expect(routeOf('/o/x', '/')).toBe('/o/x');
    expect(routeOf('/yanotaX/o/x', '/yanota/')).toBe('/yanotaX/o/x'); // not under the base
  });

  it('appUrl builds absolute URLs under the base (Dropbox redirect URI)', () => {
    expect(appUrl('/auth/dropbox', 'https://drosado.github.io', '/yanota/')).toBe('https://drosado.github.io/yanota/auth/dropbox');
    expect(appUrl('/auth/dropbox', 'http://localhost:5173', '/')).toBe('http://localhost:5173/auth/dropbox');
  });
});
