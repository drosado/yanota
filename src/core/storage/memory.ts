/** In-memory RemoteStorage: used by tests and as a reference implementation. */
import { ConflictError, type ChangeSet, type RemoteStorage } from './types';

interface Change {
  seq: number;
  path: string;
  deleted: boolean;
}

export class MemoryStorage implements RemoteStorage {
  readonly kind = 'memory';

  constructor(readonly account = 'memory-account') {}

  async accountId() {
    return this.account;
  }
  files = new Map<string, { content: string; rev: string }>();
  private log: Change[] = [];
  private seq = 0;

  private record(path: string, deleted: boolean) {
    this.log.push({ seq: ++this.seq, path, deleted });
  }

  async list(cursor?: string): Promise<ChangeSet> {
    if (cursor === undefined) {
      return {
        changed: [...this.files].map(([path, f]) => ({ path, rev: f.rev })),
        deleted: [],
        cursor: String(this.seq),
        reset: true,
      };
    }
    const since = Number(cursor);
    const latest = new Map<string, boolean>();
    for (const c of this.log) if (c.seq > since) latest.set(c.path, c.deleted);
    const changed = [];
    const deleted = [];
    for (const [path, isDeleted] of latest) {
      const f = this.files.get(path);
      if (isDeleted || !f) deleted.push(path);
      else changed.push({ path, rev: f.rev });
    }
    return { changed, deleted, cursor: String(this.seq), reset: false };
  }

  async read(path: string) {
    const f = this.files.get(path);
    if (!f) throw new Error(`Not found: ${path}`);
    return { ...f };
  }

  async write(path: string, content: string, expectedRev: string | null) {
    const cur = this.files.get(path);
    if ((cur?.rev ?? null) !== expectedRev) throw new ConflictError(path);
    const rev = `r${this.seq + 1}`;
    this.files.set(path, { content, rev });
    this.record(path, false);
    return { rev };
  }

  async remove(path: string, expectedRev?: string) {
    const cur = this.files.get(path);
    if (!cur) return;
    if (expectedRev !== undefined && cur.rev !== expectedRev) throw new ConflictError(path);
    this.files.delete(path);
    this.record(path, true);
  }

  /** Deletes a folder the way Dropbox reports it: one deleted entry for the folder, none for its files. */
  removeFolder(folder: string) {
    const prefix = folder.toLowerCase() + '/';
    for (const path of [...this.files.keys()]) if (path.toLowerCase().startsWith(prefix)) this.files.delete(path);
    this.record(folder, true);
  }

  /** Simulate an edit made on another device. */
  externalWrite(path: string, content: string) {
    const rev = `r${this.seq + 1}`;
    this.files.set(path, { content, rev });
    this.record(path, false);
  }
}
