/** Local working copy + index in IndexedDB. Always rebuildable from remote storage. */
import { Dexie, type EntityTable } from 'dexie';
import { extractLinks } from './links';
import { objectPath, type YObject } from './types';

export interface StoredObject extends YObject {
  /** Outgoing links (multi-entry index → backlinks query). */
  links: string[];
  /** Dates (YYYY-MM-DD) this object shows up on in the calendar (multi-entry index). */
  calDates: string[];
  path: string;
  /** Lower-cased path: some backends (Dropbox) report deletions in lower case. */
  pathKey: string;
  /** Last remote revision we synced with; null = never uploaded. */
  remoteRev: string | null;
  /** 1 = has local changes not yet pushed. (IndexedDB can't index booleans.) */
  dirty: 0 | 1;
  /** 1 = deleted locally, remote delete pending. */
  deleted: 0 | 1;
  /** Bumped on every local edit; lets sync detect edits made during an upload. */
  version: number;
}

export interface MetaRow {
  key: string;
  value: unknown;
}

export type YanotaDB = Dexie & {
  objects: EntityTable<StoredObject, 'id'>;
  meta: EntityTable<MetaRow, 'key'>;
};

export function createDb(name = 'yanota', options?: ConstructorParameters<typeof Dexie>[1]): YanotaDB {
  const db = new Dexie(name, options) as YanotaDB;
  db.version(1).stores({
    objects: 'id, type, *links, *calDates, pathKey, dirty, updated',
    meta: 'key',
  });
  return db;
}

export function calendarDates(obj: YObject): string[] {
  const out = new Set<string>();
  const day = (v: unknown) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v) ? v.slice(0, 10) : null);
  const add = (v: unknown) => {
    const d = day(v);
    if (d) out.add(d);
  };
  switch (obj.type) {
    case 'daily':
      add(obj.props.date);
      break;
    case 'meeting':
      add(obj.props.start);
      break;
    case 'task':
    case 'project':
      add(obj.props.due);
      break;
  }
  return [...out];
}

/** Build the stored row (derived index fields) for an object. */
export function toStored(
  obj: YObject,
  sync: Pick<StoredObject, 'remoteRev' | 'dirty'> & Partial<Pick<StoredObject, 'deleted' | 'version' | 'path'>>,
): StoredObject {
  const path = sync.path ?? objectPath(obj);
  return {
    ...obj,
    links: extractLinks(obj),
    calDates: calendarDates(obj),
    path,
    pathKey: path.toLowerCase(),
    remoteRev: sync.remoteRev,
    dirty: sync.dirty,
    deleted: sync.deleted ?? 0,
    version: sync.version ?? 0,
  };
}

export function fromStored(s: StoredObject): YObject {
  const { id, type, title, created, updated, props, body } = s;
  return { id, type, title, created, updated, props, body };
}

export async function getMeta<T>(db: YanotaDB, key: string): Promise<T | undefined> {
  return (await db.meta.get(key))?.value as T | undefined;
}

export async function setMeta(db: YanotaDB, key: string, value: unknown): Promise<void> {
  await db.meta.put({ key, value });
}
