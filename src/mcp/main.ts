/**
 * yanota-mcp: an MCP server (stdio) giving AI agents read-only access to yanota's files.
 *
 *   yanota-mcp login              connect Dropbox (once)
 *   yanota-mcp logout             revoke and forget the Dropbox token
 *   yanota-mcp [--dir <folder>]   serve over stdio, from Dropbox or from a local folder
 *
 * Options: --app-url <url> (links to objects), --app-key <key> (Dropbox app; also YANOTA_DROPBOX_APP_KEY).
 */
import { chmodSync, mkdirSync, statSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { parseArgs } from 'node:util';
import { BUILTIN_DROPBOX_APP_KEY } from '../config';
import { DropboxStorage, type DropboxTokens, type TokenStore } from '../core/storage/dropbox';
import { finishDropboxLogin, startDropboxLogin } from './dropboxLogin';
import { FolderStorage } from './folderStorage';
import { Mirror, type MirrorState, type MirrorStore } from './mirror';
import { liveIndex, yanotaServer } from './server';

const VERSION = '0.1.0';
const DEFAULT_APP_URL = 'https://drosado.github.io/yanota/';

const configDir = () => join(process.env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'yanota');
const cacheDir = () => join(process.env.XDG_CACHE_HOME || join(homedir(), '.cache'), 'yanota');

function readJson<T>(path: string): T | null {
  try {
    return JSON.parse(readFileSync(path, 'utf8')) as T;
  } catch {
    return null;
  }
}

/** Writes `data` readable by the user only (the token, and note contents in the cache). */
function writePrivate(path: string, data: string) {
  const dir = join(path, '..');
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const tmp = `${path}.${process.pid}.tmp`;
  writeFileSync(tmp, data, { mode: 0o600 });
  chmodSync(tmp, 0o600);
  renameSync(tmp, path);
}

function fileTokenStore(path: string): TokenStore {
  return {
    load: () => readJson<DropboxTokens>(path),
    save: (t) => (t ? writePrivate(path, JSON.stringify(t)) : rmSync(path, { force: true })),
  };
}

function fileMirrorStore(path: string): MirrorStore {
  return { load: () => readJson<MirrorState>(path), save: (s) => writePrivate(path, JSON.stringify(s)) };
}

const memoryMirrorStore = (): MirrorStore => ({ load: () => null, save: () => {} });

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { dir: { type: 'string' }, 'app-url': { type: 'string' }, 'app-key': { type: 'string' }, help: { type: 'boolean', short: 'h' } },
  });
  const appKey = values['app-key'] || process.env.YANOTA_DROPBOX_APP_KEY || BUILTIN_DROPBOX_APP_KEY;
  // A refresh token works only with the app key it was issued to.
  const tokenPath = join(configDir(), appKey === BUILTIN_DROPBOX_APP_KEY ? 'dropbox.json' : `dropbox-${appKey}.json`);
  const tokens = fileTokenStore(tokenPath);
  const command = positionals[0];

  if (values.help) {
    process.stdout.write('Usage: yanota-mcp [login | logout] [--dir <folder>] [--app-url <url>] [--app-key <key>]\n');
    return;
  }
  if (command === 'login') {
    const login = await startDropboxLogin(appKey);
    process.stdout.write(`Open this page, allow access, and paste the code Dropbox shows:\n\n  ${login.url}\n\n`);
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    const code = await rl.question('Code: ');
    rl.close();
    const next = await finishDropboxLogin(appKey, login, code);
    if (tokens.load()) await new DropboxStorage(appKey, tokens).revoke().catch(() => {});
    tokens.save(next);
    rmSync(join(cacheDir(), `dropbox-${appKey}.json`), { force: true });
    process.stdout.write(`Connected. The token is in ${tokenPath}.\n`);
    return;
  }
  if (command === 'logout') {
    if (tokens.load()) await new DropboxStorage(appKey, tokens).revoke().catch(() => {});
    tokens.save(null);
    rmSync(join(cacheDir(), `dropbox-${appKey}.json`), { force: true });
    process.stdout.write('Disconnected from Dropbox.\n');
    return;
  }
  if (command) throw new Error(`Unknown command: ${command}`);
  if (values.dir && !statSync(values.dir, { throwIfNoEntry: false })?.isDirectory()) throw new Error(`Not a folder: ${values.dir}`);

  const mirror = values.dir
    ? new Mirror(new FolderStorage(values.dir), memoryMirrorStore())
    : new Mirror(new DropboxStorage(appKey, tokens), fileMirrorStore(join(cacheDir(), `dropbox-${appKey}.json`)));
  const index = liveIndex(mirror, {
    loginHint: values.dir ? '' : 'Run `yanota-mcp login` in a terminal to connect Dropbox',
    log: (msg) => process.stderr.write(msg + '\n'),
  });
  const server = yanotaServer(index, values['app-url'] || DEFAULT_APP_URL, VERSION);
  process.stdin.setEncoding('utf8');
  await server.serve(process.stdin, (line) => process.stdout.write(line));
}

main().catch((e: unknown) => {
  process.stderr.write(`yanota-mcp: ${e instanceof Error ? e.message : String(e)}\n`);
  process.exit(1);
});
