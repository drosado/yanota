/** Read-only `RemoteStorage` over a local folder laid out like the Dropbox app folder (Node only). */
import { readdir, readFile, stat } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
import type { ChangeSet, RemoteEntry, RemoteStorage } from '../core/storage/types';

export class FolderStorage implements RemoteStorage {
  readonly kind = 'folder';

  constructor(private root: string) {}

  /** Always a full listing; a file's revision is its modification time and size. */
  async list(): Promise<ChangeSet> {
    const changed: RemoteEntry[] = [];
    const walk = async (dir: string) => {
      for (const d of await readdir(dir, { withFileTypes: true })) {
        const full = join(dir, d.name);
        if (d.isDirectory()) await walk(full);
        else if (d.isFile() && d.name.toLowerCase().endsWith('.md')) changed.push({ path: relative(this.root, full).split(sep).join('/'), rev: await this.rev(full) });
      }
    };
    await walk(this.root);
    return { changed, deleted: [], cursor: '', reset: true };
  }

  private async rev(full: string): Promise<string> {
    const s = await stat(full);
    return `${s.mtimeMs}-${s.size}`;
  }

  async read(path: string) {
    const full = join(this.root, ...path.split('/'));
    const rev = await this.rev(full);
    return { content: await readFile(full, 'utf8'), rev };
  }

  async write(): Promise<{ rev: string }> {
    throw new Error('The folder source is read-only');
  }

  async remove(): Promise<void> {
    throw new Error('The folder source is read-only');
  }
}
