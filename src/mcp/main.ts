/**
 * yanota-mcp: an MCP server (stdio) giving AI agents read-only access to yanota's files.
 *
 *   yanota-mcp login              connect Dropbox (once)
 *   yanota-mcp logout             revoke and forget the Dropbox token
 *   yanota-mcp [--dir <folder>]   serve over stdio, from Dropbox or from a local folder
 *
 * Options: --app-url <url> (links to objects), --app-key <key> (Dropbox app; also YANOTA_DROPBOX_APP_KEY).
 */
import { rmSync, statSync } from 'node:fs';
import { createInterface } from 'node:readline/promises';
import { parseArgs } from 'node:util';
import { BUILTIN_DROPBOX_APP_KEY } from '../config';
import { DropboxStorage } from '../core/storage/dropbox';
import { finishDropboxLogin, startDropboxLogin } from './dropboxLogin';
import { cachePath, fileMirrorStore, fileTokenStore, tokenPath as tokenPathFor } from './files';
import { FolderStorage } from './folderStorage';
import { Mirror, type MirrorStore } from './mirror';
import { liveIndex, yanotaServer } from './server';

const VERSION = '0.1.0';
const DEFAULT_APP_URL = 'https://drosado.github.io/yanota/';

const memoryMirrorStore = (): MirrorStore => ({ load: () => null, save: () => {} });

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { dir: { type: 'string' }, 'app-url': { type: 'string' }, 'app-key': { type: 'string' }, help: { type: 'boolean', short: 'h' } },
  });
  const appKey = values['app-key'] || process.env.YANOTA_DROPBOX_APP_KEY || BUILTIN_DROPBOX_APP_KEY;
  const tokenPath = tokenPathFor(appKey);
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
    rmSync(cachePath(appKey), { force: true });
    process.stdout.write(`Connected. The token is in ${tokenPath}.\n`);
    return;
  }
  if (command === 'logout') {
    if (tokens.load()) await new DropboxStorage(appKey, tokens).revoke().catch(() => {});
    tokens.save(null);
    rmSync(cachePath(appKey), { force: true });
    process.stdout.write('Disconnected from Dropbox.\n');
    return;
  }
  if (command) throw new Error(`Unknown command: ${command}`);
  if (values.dir && !statSync(values.dir, { throwIfNoEntry: false })?.isDirectory()) throw new Error(`Not a folder: ${values.dir}`);

  const mirror = values.dir
    ? new Mirror(new FolderStorage(values.dir), memoryMirrorStore())
    : new Mirror(new DropboxStorage(appKey, tokens), fileMirrorStore(cachePath(appKey)));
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
