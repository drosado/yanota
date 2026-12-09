/**
 * Remote storage contract. Every backend (Dropbox, S3, Google Drive, local folder…)
 * implements this small interface; the SyncEngine does the rest.
 */

export interface RemoteEntry {
  /** Path relative to the storage root, e.g. "tasks/01J….md". No leading slash. */
  path: string;
  /** Opaque revision id (Dropbox rev, S3 ETag, Drive version…). */
  rev: string;
}

export interface ChangeSet {
  changed: RemoteEntry[];
  /** Deleted files and folders: a deleted folder stands for everything under it. */
  deleted: string[];
  /** Pass back into list() to get only later changes. */
  cursor: string;
  /** True when this is a full listing (first sync or cursor expired). */
  reset: boolean;
}

/** Whether `path` is `deleted` or lies under it (compared lower-cased). */
export function isUnder(path: string, deleted: string): boolean {
  const p = path.toLowerCase();
  const d = deleted.toLowerCase();
  return p === d || p.startsWith(d + '/');
}

export class ConflictError extends Error {
  constructor(public path: string) {
    super(`Remote file changed since last sync: ${path}`);
    this.name = 'ConflictError';
  }
}

export class AuthError extends Error {
  constructor(message = 'Not authorized with remote storage') {
    super(message);
    this.name = 'AuthError';
  }
}

export interface RemoteStorage {
  readonly kind: string;
  /** Full listing when cursor is undefined, else changes since cursor. `changed` has only *.md files. */
  list(cursor?: string): Promise<ChangeSet>;
  read(path: string): Promise<{ content: string; rev: string }>;
  /**
   * Write a file. expectedRev = rev we last saw (update only if unchanged), or null
   * (create; fail if it already exists). Throws ConflictError on mismatch.
   */
  write(path: string, content: string, expectedRev: string | null): Promise<{ rev: string }>;
  /**
   * Delete a file. With expectedRev, delete only if the file is still at that revision
   * (throws ConflictError otherwise). A file that no longer exists is not an error.
   */
  remove(path: string, expectedRev?: string): Promise<void>;
  /** Id of the account (and, for Dropbox, the app) whose files the storage holds, if the backend has accounts. */
  accountId?(): Promise<string>;
}
