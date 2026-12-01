import { createDb, type YanotaDB } from '../db';
import { Repo } from '../repo';
import type { RemoteStorage } from '../storage/types';
import { SyncEngine } from '../sync';

let n = 0;

/** A fresh, isolated IndexedDB (fake-indexeddb) per call. */
export function freshDb(): YanotaDB {
  return createDb(`test-${Date.now()}-${++n}`);
}

/** Deterministic clock: each call advances one second from the start time. */
export function clock(start = '2026-11-27T10:00:00.000Z') {
  let t = new Date(start).getTime();
  return () => new Date((t += 1000));
}

export function device(remote: RemoteStorage) {
  const db = freshDb();
  const now = clock();
  return { db, repo: new Repo(db, now), sync: new SyncEngine(db, remote, now) };
}
