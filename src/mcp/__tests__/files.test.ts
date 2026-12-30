import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { BUILTIN_DROPBOX_APP_KEY } from '../../config';
import { cachePath, fileMirrorStore, fileTokenStore, tokenPath, writePrivate } from '../files';

let root = '';
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'yanota-files-'));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const mode = (path: string) => statSync(path).mode & 0o777;
const env = () => ({ XDG_CONFIG_HOME: join(root, 'config'), XDG_CACHE_HOME: join(root, 'cache') });

describe('yanota-mcp files', () => {
  it('keeps one token file per app key, and the cache per app key, under the XDG folders', () => {
    expect(tokenPath(BUILTIN_DROPBOX_APP_KEY, env())).toBe(join(root, 'config', 'yanota', 'dropbox.json'));
    expect(tokenPath('other', env())).toBe(join(root, 'config', 'yanota', 'dropbox-other.json'));
    expect(cachePath('other', env())).toBe(join(root, 'cache', 'yanota', 'dropbox-other.json'));
  });

  it('without XDG folders, uses ~/.config and ~/.cache', () => {
    expect(tokenPath('k', {})).toBe(join(homedir(), '.config', 'yanota', 'dropbox-k.json'));
    expect(cachePath('k', {})).toBe(join(homedir(), '.cache', 'yanota', 'dropbox-k.json'));
  });

  it('writes the token readable by the user only, in a user-only folder; saving null deletes it', () => {
    const path = tokenPath('k', env());
    const store = fileTokenStore(path);
    expect(store.load()).toBeNull();
    const t = { accessToken: 'a', refreshToken: 'r', expiresAt: 1 };
    store.save(t);
    expect(store.load()).toEqual(t);
    expect(mode(path)).toBe(0o600);
    expect(mode(join(root, 'config', 'yanota'))).toBe(0o700);
    store.save(null);
    expect(store.load()).toBeNull();
  });

  it('a temporary file left behind with wider permissions does not widen the result', () => {
    const path = join(root, 'private', 'cache.json');
    mkdirSync(join(root, 'private'));
    writeFileSync(`${path}.${process.pid}.tmp`, 'old', { mode: 0o644 });
    writePrivate(path, 'new');
    expect(readFileSync(path, 'utf8')).toBe('new');
    expect(mode(path)).toBe(0o600);
  });

  it('the mirror cache round-trips; an unreadable cache loads as nothing', () => {
    const path = cachePath('k', env());
    const store = fileMirrorStore(path);
    store.save({ cursor: 'c', files: { 'notes/a.md': { rev: '1', content: 'A' } } });
    expect(store.load()).toEqual({ cursor: 'c', files: { 'notes/a.md': { rev: '1', content: 'A' } } });
    expect(mode(path)).toBe(0o600);
    writeFileSync(path, '{broken');
    expect(store.load()).toBeNull();
  });
});
