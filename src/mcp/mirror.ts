/** A local copy of the files in remote storage, kept current by downloading only what changed. */
import type { RemoteStorage } from '../core/storage/types';

export interface MirrorState {
  cursor: string | null;
  /** Storage path → revision and content. */
  files: Record<string, { rev: string; content: string }>;
}

/** Persistence for the mirror between runs (e.g. a cache file). */
export interface MirrorStore {
  load(): MirrorState | null;
  save(state: MirrorState): void;
}

export class Mirror {
  private state: MirrorState;

  constructor(
    private remote: RemoteStorage,
    private store: MirrorStore,
  ) {
    const s = store.load();
    this.state = s && typeof s.files === 'object' && s.files ? s : { cursor: null, files: {} };
  }

  /** Path → content of every file, as of the last `refresh`. */
  files(): [string, string][] {
    return Object.entries(this.state.files).map(([path, f]) => [path, f.content]);
  }

  /**
   * Applies the remote changes since the last refresh (all files on the first one) and saves the state.
   * @returns whether any file was added, changed or removed.
   */
  async refresh(): Promise<boolean> {
    const cs = await this.remote.list(this.state.cursor ?? undefined);
    // Keyed by lower-case path: Dropbox reports deletions in lower case.
    const prev = new Map(Object.entries(this.state.files).map(([p, f]) => [p.toLowerCase(), { path: p, ...f }]));
    const next = new Map(cs.reset ? [] : prev);
    for (const path of cs.deleted) next.delete(path.toLowerCase());
    let downloaded = false;
    for (const e of cs.changed) {
      const key = e.path.toLowerCase();
      const known = prev.get(key);
      if (known && known.rev === e.rev) {
        next.set(key, { ...known, path: e.path });
        continue;
      }
      const { content, rev } = await this.remote.read(e.path);
      next.set(key, { path: e.path, rev, content });
      downloaded = true;
    }
    const changed = downloaded || next.size !== prev.size || [...prev.keys()].some((k) => !next.has(k));
    const cursorMoved = cs.cursor !== this.state.cursor;
    this.state = { cursor: cs.cursor, files: Object.fromEntries([...next.values()].map(({ path, rev, content }) => [path, { rev, content }])) };
    if (changed || cursorMoved) this.store.save(this.state);
    return changed;
  }
}
