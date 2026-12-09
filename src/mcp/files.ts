/** Where yanota-mcp keeps its Dropbox token and its copy of the files (Node only). */
import { chmodSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { BUILTIN_DROPBOX_APP_KEY } from '../config';
import type { DropboxTokens, TokenStore } from '../core/storage/dropbox';
import type { MirrorState, MirrorStore } from './mirror';

type Env = Record<string, string | undefined>;

/** The token file for an app key: a refresh token works only with the key it was issued to. */
export function tokenPath(appKey: string, env: Env = process.env): string {
  const dir = join(env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'yanota');
  return join(dir, appKey === BUILTIN_DROPBOX_APP_KEY ? 'dropbox.json' : `dropbox-${appKey}.json`);
}

/** The cached copy of the files of the Dropbox app with this key. */
export function cachePath(appKey: string, env: Env = process.env): string {
  return join(env.XDG_CACHE_HOME || join(homedir(), '.cache'), 'yanota', `dropbox-${appKey}.json`);
}

function readJson<T>(path: string): T | null {
  try {
    return JSON.parse(readFileSync(path, 'utf8')) as T;
  } catch {
    return null;
  }
}

/** Replaces `path` with `data`, readable by the user only, creating its folder (also user-only) if needed. */
export function writePrivate(path: string, data: string) {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const tmp = `${path}.${process.pid}.tmp`;
  writeFileSync(tmp, data, { mode: 0o600 });
  // `mode` applies only when the file is created; a temporary file left by a crashed run keeps its permissions.
  chmodSync(tmp, 0o600);
  renameSync(tmp, path);
}

/** Saving null deletes the file. */
export function fileTokenStore(path: string): TokenStore {
  return {
    load: () => readJson<DropboxTokens>(path),
    save: (t) => (t ? writePrivate(path, JSON.stringify(t)) : rmSync(path, { force: true })),
  };
}

export function fileMirrorStore(path: string): MirrorStore {
  return { load: () => readJson<MirrorState>(path), save: (s) => writePrivate(path, JSON.stringify(s)) };
}
