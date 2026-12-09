/**
 * SyncEngine: reconciles the local IndexedDB working copy with a RemoteStorage.
 *
 *   pull: fetch remote changes since the last cursor; clean local copies are replaced,
 *         dirty ones are kept and the remote version is saved as a "conflicted copy".
 *   push: upload dirty objects with optimistic concurrency (expected rev); a rev
 *         mismatch triggers another pull + push.
 */
import { ulid } from 'ulid';
import { fromStored, getMeta, setMeta, toStored, type StoredObject, type YanotaDB } from './db';
import { parseObject, serializeObject } from './markdown';
import { RESERVED_PATHS } from './preferencesFile';
import { withoutPushState } from './calendarPush';
import { isEmptyDaily } from './repo';
import { AuthError, ConflictError, isUnder, type RemoteStorage } from './storage/types';
import type { YObject } from './types';

export type SyncState = 'idle' | 'syncing' | 'error' | 'unauthorized';

/** A file of yanota's own (e.g. the synced preferences) that the engine syncs for someone else; never an object. */
export interface SettingsChannel {
  readonly path: string;
  /** The remote revision last received or uploaded; null when none. */
  readonly rev: string | null;
  /** A local change is waiting to be uploaded (counted in `SyncStatus.pending`). */
  readonly unsent: boolean;
  /** The remote file changed (or appeared). */
  received(content: string, rev: string): void;
  /** The remote file is gone. */
  removed(): void;
  /** What to upload, if anything, and the revision it replaces (null: create). */
  outgoing(): { content: string; baseRev: string | null } | null;
  uploaded(rev: string): void;
  /** The storage now belongs to another account: forget the remote state. */
  reset(): void;
}

export interface SyncStatus {
  state: SyncState;
  lastSync: string | null;
  error: string | null;
  pending: number;
}

const CURSOR_KEY = (kind: string) => `sync.cursor.${kind}`;
const ACCOUNT_KEY = (kind: string) => `sync.account.${kind}`;

export class SyncEngine {
  private running: Promise<void> | null = null;
  private again = false;
  private account: string | undefined;
  private listeners = new Set<(s: SyncStatus) => void>();
  status: SyncStatus = { state: 'idle', lastSync: null, error: null, pending: 0 };

  constructor(
    private db: YanotaDB,
    private remote: RemoteStorage,
    private now: () => Date = () => new Date(),
    settings: SettingsChannel | SettingsChannel[] = [],
  ) {
    this.settings = Array.isArray(settings) ? settings : [settings];
  }

  private settings: SettingsChannel[];

  subscribe(fn: (s: SyncStatus) => void): () => void {
    this.listeners.add(fn);
    fn(this.status);
    return () => this.listeners.delete(fn);
  }

  private setStatus(patch: Partial<SyncStatus>) {
    this.status = { ...this.status, ...patch };
    for (const fn of this.listeners) fn(this.status);
  }

  /** Run a full sync. Concurrent calls coalesce into (at most) one follow-up run. */
  sync(): Promise<void> {
    if (this.running) {
      this.again = true;
      return this.running;
    }
    this.running = (async () => {
      try {
        do {
          this.again = false;
          await this.runOnce();
        } while (this.again);
      } finally {
        this.running = null;
      }
    })();
    return this.running;
  }

  private async runOnce() {
    this.setStatus({ state: 'syncing', error: null });
    try {
      await this.checkAccount();
      await this.pull();
      const conflicted = await this.push();
      if (conflicted) {
        await this.pull();
        await this.push();
      }
      this.setStatus({
        state: 'idle',
        lastSync: this.now().toISOString(),
        pending: (await this.db.objects.where('dirty').equals(1).count()) + this.settings.filter((c) => c.unsent).length,
      });
    } catch (e) {
      const unauthorized = e instanceof AuthError;
      this.setStatus({ state: unauthorized ? 'unauthorized' : 'error', error: e instanceof Error ? e.message : String(e) });
      throw e;
    }
  }

  /**
   * When the storage now belongs to a different account than the one last synced with, forget
   * the old account's sync state: every local object is uploaded to the new account as new, and
   * deletions pending for the old account are dropped.
   */
  private async checkAccount(): Promise<void> {
    if (!this.remote.accountId) return;
    const key = ACCOUNT_KEY(this.remote.kind);
    // The account cannot change for one storage instance: ask once per engine.
    this.account ??= await this.remote.accountId();
    const current = this.account;
    await this.db.transaction('rw', this.db.objects, this.db.meta, async () => {
      const previous = await getMeta<string>(this.db, key);
      if (previous === current) return;
      if (previous !== undefined) {
        await this.db.objects.filter((o) => o.deleted === 1).delete();
        await this.db.objects.toCollection().modify({ remoteRev: null, dirty: 1 });
        await this.db.meta.delete(CURSOR_KEY(this.remote.kind));
        for (const c of this.settings) c.reset();
      }
      await setMeta(this.db, key, current);
    });
  }

  async pull(): Promise<void> {
    const key = CURSOR_KEY(this.remote.kind);
    const cursor = await getMeta<string>(this.db, key);
    const cs = await this.remote.list(cursor || undefined);

    const reserved = (path: string) => RESERVED_PATHS.includes(path.toLowerCase());
    for (const channel of this.settings) {
      const mine = (path: string) => path.toLowerCase() === channel.path.toLowerCase();
      for (const entry of cs.changed.filter((e) => mine(e.path))) {
        if (entry.rev === channel.rev) continue;
        const { content, rev } = await this.remote.read(entry.path);
        channel.received(content, rev);
      }
      if (cs.deleted.some((d) => isUnder(channel.path, d)) || (cs.reset && channel.rev && !cs.changed.some((e) => mine(e.path)))) channel.removed();
    }
    cs.changed = cs.changed.filter((e) => !reserved(e.path));
    cs.deleted = cs.deleted.filter((p) => !reserved(p));

    if (cs.reset) {
      // Full listing: clean local objects whose file no longer exists were deleted remotely.
      const present = new Set(cs.changed.map((e) => e.path.toLowerCase()));
      const gone = await this.db.objects
        .filter((o) => o.remoteRev !== null && !o.dirty && !present.has(o.pathKey))
        .primaryKeys();
      await this.db.objects.bulkDelete(gone);
    }

    for (const entry of cs.changed) {
      const pathKey = entry.path.toLowerCase();
      const known = await this.db.objects.where('pathKey').equals(pathKey).first();
      if (known && known.remoteRev === entry.rev) continue;
      const { content, rev } = await this.remote.read(entry.path);
      const remoteObj = parseObject(content, entry.path);
      // Re-read the local copy inside the transaction: it may have been edited while we
      // were downloading, and the merge decision must see that edit.
      await this.db.transaction('rw', this.db.objects, async () => {
        const local = await this.db.objects.where('pathKey').equals(pathKey).first();
        await this.applyRemote(local, remoteObj, entry.path, rev, content);
      });
    }

    for (const path of cs.deleted) {
      const key = path.toLowerCase();
      const affected = await this.db.objects.where('pathKey').equals(key).or('pathKey').startsWith(key + '/').toArray();
      for (const local of affected) {
        if (local.dirty && !local.deleted) {
          // Edited here, deleted there: keep the edit, it will be re-created remotely.
          await this.db.objects.update(local.id, { remoteRev: null });
        } else {
          await this.db.objects.delete(local.id);
        }
      }
    }

    await setMeta(this.db, key, cs.cursor);
  }

  private async applyRemote(local: StoredObject | undefined, remoteObj: YObject, path: string, rev: string, content: string) {
    // Same id stored under another path (e.g. a file was moved remotely): use the local row.
    local ??= await this.db.objects.get(remoteObj.id);

    if (!local || !local.dirty) {
      await this.db.objects.put(toStored(remoteObj, { remoteRev: rev, dirty: 0, path, version: local?.version ?? 0 }));
      if (local && local.id !== remoteObj.id) await this.db.objects.delete(local.id);
      return;
    }

    if (local.deleted) {
      // Deleted here, edited there: the remote edit wins (don't lose data).
      await this.db.objects.put(toStored(remoteObj, { remoteRev: rev, dirty: 0, path, version: local.version }));
      return;
    }

    // Both sides changed.
    if (serializeObject(fromStored(local)) === content) {
      await this.db.objects.update(local.id, { remoteRev: rev, dirty: 0 });
      return;
    }
    if (isEmptyDaily(local)) {
      // An empty daily note on this device: just adopt the remote one.
      await this.db.objects.put(toStored(remoteObj, { remoteRev: rev, dirty: 0, path, version: local.version }));
      return;
    }
    // Keep the local edit (it will overwrite the remote on push) and preserve the remote
    // version as a separate object so nothing is lost.
    const stamp = this.now().toISOString().slice(0, 16).replace('T', ' ');
    const copy: YObject = {
      ...remoteObj,
      id: ulid(),
      // A second daily note for the same date would map to the same file: keep copies as notes.
      type: remoteObj.type === 'daily' ? 'note' : remoteObj.type,
      title: `${remoteObj.title} (conflicted copy ${stamp})`,
      // The copy is a separate meeting: the original's Google Calendar event is not its own.
      props: { ...withoutPushState(remoteObj.props), conflictOf: local.id },
    };
    await this.db.objects.put(toStored(copy, { remoteRev: null, dirty: 1, version: 1 }));
    await this.db.objects.update(local.id, { remoteRev: rev });
  }

  /** Upload local changes. Returns true if any write hit a remote conflict. */
  async push(): Promise<boolean> {
    let conflicted = false;
    const dirty = await this.db.objects.where('dirty').equals(1).toArray();
    for (const o of dirty) {
      try {
        if (o.deleted) {
          // Delete only the revision we last saw: an edit made elsewhere since then wins.
          if (o.remoteRev !== null) await this.remote.remove(o.path, o.remoteRev);
          await this.db.transaction('rw', this.db.objects, async () => {
            const cur = await this.db.objects.get(o.id);
            if (!cur) return;
            // Recreated locally during the delete (e.g. a daily note edited again): keep it and
            // upload it as a new file.
            if (cur.version !== o.version) await this.db.objects.update(o.id, { remoteRev: null });
            else await this.db.objects.delete(o.id);
          });
          continue;
        }
        const { rev } = await this.remote.write(o.path, serializeObject(fromStored(o)), o.remoteRev);
        await this.db.transaction('rw', this.db.objects, async () => {
          const cur = await this.db.objects.get(o.id);
          if (!cur) return;
          // If it was edited during the upload, stay dirty (next push sends the newer version).
          await this.db.objects.update(o.id, { remoteRev: rev, dirty: cur.version === o.version ? 0 : 1 });
        });
      } catch (e) {
        if (e instanceof ConflictError) conflicted = true;
        else throw e;
      }
    }
    for (const channel of this.settings) {
      const out = channel.outgoing();
      if (!out) continue;
      try {
        const { rev } = await this.remote.write(channel.path, out.content, out.baseRev);
        channel.uploaded(rev);
      } catch (e) {
        if (!(e instanceof ConflictError)) throw e;
        conflicted = true;
        // An incremental listing omits a file that existed before the cursor, so read it here.
        const current = await this.remote.read(channel.path).catch(() => null);
        if (current) channel.received(current.content, current.rev);
      }
    }
    return conflicted;
  }
}
