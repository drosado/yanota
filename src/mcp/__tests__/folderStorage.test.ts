import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { FolderStorage } from '../folderStorage';

let root = '';
afterEach(() => {
  if (root) rmSync(root, { recursive: true, force: true });
});

describe('FolderStorage', () => {
  it('lists Markdown files in all subfolders with storage-style paths', async () => {
    root = mkdtempSync(join(tmpdir(), 'yanota-folder-'));
    mkdirSync(join(root, 'notes'));
    mkdirSync(join(root, '.yanota'));
    writeFileSync(join(root, 'notes', 'a.md'), 'A');
    writeFileSync(join(root, 'notes', 'pic.png'), 'x');
    writeFileSync(join(root, '.yanota', 'preferences.md'), 'P');
    writeFileSync(join(root, 'Loose.MD'), 'L');
    const cs = await new FolderStorage(root).list();
    expect(cs.reset).toBe(true);
    expect(cs.changed.map((e) => e.path).sort()).toEqual(['.yanota/preferences.md', 'Loose.MD', 'notes/a.md']);
  });

  it('reads files, and a file gets a new revision when it changes', async () => {
    root = mkdtempSync(join(tmpdir(), 'yanota-folder-'));
    mkdirSync(join(root, 'notes'));
    const path = join(root, 'notes', 'a.md');
    writeFileSync(path, 'A');
    utimesSync(path, 1000, 1000);
    const storage = new FolderStorage(root);
    const before = (await storage.list()).changed[0].rev;
    expect(await storage.read('notes/a.md')).toEqual({ content: 'A', rev: before });
    writeFileSync(path, 'A changed');
    utimesSync(path, 2000, 2000);
    expect((await storage.list()).changed[0].rev).not.toBe(before);
  });

  it('is read-only', async () => {
    const storage = new FolderStorage(tmpdir());
    await expect(storage.write()).rejects.toThrow('read-only');
    await expect(storage.remove()).rejects.toThrow('read-only');
  });
});
