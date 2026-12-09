/**
 * A small settings file in remote storage (under `.yanota/`) that every device shares, kept as a
 * `SettingsChannel` for the sync engine. The newer change wins (by its `updated` time); there is no
 * conflicted copy. State is persisted through `store`, so it survives reloads.
 */
import type { SettingsChannel } from './sync';

export interface SyncedFileFormat<T> {
  path: string;
  empty: T;
  parse(content: string): { value: T; updated: string | null };
  serialize(value: T, updated: string): string;
}

/** Persistence for the channel's state (e.g. one localStorage key). */
export interface StateStore {
  load(): string | null;
  save(json: string): void;
}

interface State<T> {
  value: T;
  /** When `value` last changed on this device or in the file it came from. */
  updated: string | null;
  rev: string | null;
  dirty: boolean;
}

const time = (iso: string | null) => (iso ? Date.parse(iso) : NaN);

export class SyncedFile<T> implements SettingsChannel {
  readonly path: string;
  private state: State<T>;
  private listeners = new Set<() => void>();
  /** `updated` of the version being uploaded, so a change made meanwhile stays pending. */
  private uploading: string | null = null;

  constructor(
    private format: SyncedFileFormat<T>,
    private store: StateStore,
    private now: () => Date = () => new Date(),
  ) {
    this.path = format.path;
    this.state = this.load();
  }

  private load(): State<T> {
    try {
      const o = JSON.parse(this.store.load() ?? 'null') as Partial<State<T>> | null;
      if (o && typeof o === 'object' && typeof o.updated !== 'undefined') {
        // Stored values went through `parse` when they arrived; re-validate them the same way.
        const value = this.format.parse(this.format.serialize(o.value as T, o.updated ?? '')).value;
        return { value, updated: typeof o.updated === 'string' ? o.updated : null, rev: typeof o.rev === 'string' ? o.rev : null, dirty: o.dirty === true };
      }
    } catch {
      // Corrupt state: start empty.
    }
    return { value: this.format.empty, updated: null, rev: null, dirty: false };
  }

  private set(next: State<T>) {
    this.state = next;
    try {
      this.store.save(JSON.stringify(next));
    } catch {
      // Storage full or blocked: the state lasts for this page load only.
    }
    for (const l of this.listeners) l();
  }

  get value(): T {
    return this.state.value;
  }
  get rev(): string | null {
    return this.state.rev;
  }
  get unsent(): boolean {
    return this.state.dirty;
  }

  /** A local change: shown at once, uploaded on the next sync. */
  update(value: T) {
    this.set({ ...this.state, value, updated: this.now().toISOString(), dirty: true });
  }

  subscribe(l: () => void): () => void {
    this.listeners.add(l);
    return () => void this.listeners.delete(l);
  }

  /** Re-reads the persisted state (another tab changed it). */
  reload() {
    this.state = this.load();
    for (const l of this.listeners) l();
  }

  received(content: string, rev: string) {
    const remote = this.format.parse(content);
    const keepLocal = this.state.dirty && !(time(remote.updated) >= time(this.state.updated));
    this.set(keepLocal ? { ...this.state, rev } : { value: remote.value, updated: remote.updated, rev, dirty: false });
  }

  removed() {
    this.set({ ...this.state, rev: null, dirty: this.state.updated !== null });
  }

  reset() {
    this.removed();
  }

  outgoing() {
    if (!this.state.dirty) return null;
    const updated = this.state.updated ?? this.now().toISOString();
    this.uploading = updated;
    return { content: this.format.serialize(this.state.value, updated), baseRev: this.state.rev };
  }

  uploaded(rev: string) {
    const sent = this.uploading;
    this.uploading = null;
    this.set({ ...this.state, rev, dirty: this.state.updated !== sent });
  }
}
