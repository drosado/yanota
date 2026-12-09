/** A local copy of the files in remote storage, kept current by downloading only what changed. */
import { isUnder, type RemoteStorage } from '../core/storage/types';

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
   * @throws the first download error, after keeping the files that were downloaded.
   */
  async refresh(): Promise<boolean> {
    const cs = await this.remote.list(this.state.cursor ?? undefined);
    // Keyed by lower-case path: Dropbox reports deletions in lower case.
    const prev = new Map(Object.entries(this.state.files).map(([p, f]) => [p.toLowerCase(), { path: p, ...f }]));
    const next = new Map(cs.reset ? [] : prev);
    for (const path of cs.deleted) for (const key of [...next.keys()]) if (isUnder(key, path)) next.delete(key);
    let downloaded = false;
    let failure: unknown;
    for (const e of cs.changed) {
      const key = e.path.toLowerCase();
      const known = prev.get(key);
      if (known && known.rev === e.rev) {
        next.set(key, { ...known, path: e.path });
        continue;
      }
      try {
        const { content, rev } = await this.remote.read(e.path);
        next.set(key, { path: e.path, rev, content });
        downloaded = true;
      } catch (err) {
        if (known) next.set(key, known);
        failure ??= err;
      }
    }
    const changed = downloaded || next.size !== prev.size || [...prev.keys()].some((k) => !next.has(k));
    // After a failed download the old cursor is kept, so the next refresh lists that file again.
    const cursor = failure === undefined ? cs.cursor : this.state.cursor;
    const cursorMoved = cursor !== this.state.cursor;
    this.state = { cursor, files: Object.fromEntries([...next.values()].map(({ path, rev, content }) => [path, { rev, content }])) };
    if (changed || cursorMoved) this.store.save(this.state);
    if (failure !== undefined) throw failure;
    return changed;
  }
}
