/** All local writes go through here; every write marks the object dirty for sync. */
import { ulid } from 'ulid';
import { toStored, type StoredObject, type YanotaDB } from './db';
import { dailyId, defaultProps, defaultTagColor, normalizeTagName, type PropValue, type YObject } from './types';

export interface ObjectPatch {
  title?: string;
  props?: Record<string, PropValue>;
  body?: string;
}

export class Repo {
  private listeners = new Set<() => void>();

  constructor(
    readonly db: YanotaDB,
    private now: () => Date = () => new Date(),
  ) {}

  /** Called after every local change (the sync engine uses it to schedule a push). */
  onChange(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private changed() {
    for (const fn of this.listeners) fn();
  }

  async get(id: string): Promise<YObject | undefined> {
    const s = await this.db.objects.get(id);
    return s && !s.deleted ? s : undefined;
  }

  async create(
    type: string,
    title: string,
    init: { props?: Record<string, PropValue>; body?: string; id?: string } = {},
  ): Promise<YObject> {
    const ts = this.now().toISOString();
    const obj: YObject = {
      id: init.id ?? ulid(),
      type,
      title,
      created: ts,
      updated: ts,
      props: { ...defaultProps(type), ...(type === 'tag' ? { color: defaultTagColor(title) } : {}), ...init.props },
      body: init.body ?? '',
    };
    await this.db.transaction('rw', this.db.objects, async () => {
      // Re-creating an object whose deletion has not been pushed yet (e.g. a daily note that was
      // cleaned up and is written again) keeps its remote revision, so the push updates that file.
      const prev = init.id ? await this.db.objects.get(init.id) : undefined;
      await this.db.objects.put(
        toStored(obj, { remoteRev: prev?.remoteRev ?? null, dirty: 1, version: (prev?.version ?? 0) + 1, path: prev?.path }),
      );
    });
    this.changed();
    return obj;
  }

  /** Apply a patch. A daily note (`daily-YYYY-MM-DD`) that does not exist yet is created first. */
  async update(id: string, patch: ObjectPatch): Promise<YObject | undefined> {
    let result: StoredObject | undefined;
    await this.db.transaction('rw', this.db.objects, async () => {
      let cur = await this.db.objects.get(id);
      const date = dailyDate(id);
      if ((!cur || cur.deleted) && date) {
        await this.create('daily', formatDailyTitle(date), { id, props: { date } });
        cur = await this.db.objects.get(id);
      }
      if (!cur || cur.deleted) return;
      const next: YObject = {
        id: cur.id,
        type: cur.type,
        created: cur.created,
        title: patch.title ?? cur.title,
        props: patch.props ? { ...cur.props, ...patch.props } : cur.props,
        body: patch.body ?? cur.body,
        updated: this.now().toISOString(),
      };
      result = toStored(next, { remoteRev: cur.remoteRev, dirty: 1, version: cur.version + 1, path: cur.path });
      await this.db.objects.put(result);
    });
    if (result) this.changed();
    return result;
  }

  async remove(id: string): Promise<void> {
    await this.removeIf(id, () => true);
  }

  /** Delete `id` if `cond` holds for its current row, checked in the same transaction. Returns whether it was deleted. */
  private async removeIf(id: string, cond: (cur: StoredObject) => boolean): Promise<boolean> {
    // One transaction: e.g. a tag and its removal from every object happen together or not at all.
    const removed = await this.db.transaction('rw', this.db.objects, async () => {
      const cur = await this.db.objects.get(id);
      if (!cur || !cond(cur)) return false;
      if (cur.type === 'tag') {
        // Deleting a tag removes it from everything that has it.
        for (const o of await this.taggedWith(id)) {
          await this.update(o.id, { props: { tags: (o.props.tags as string[]).filter((t) => t !== id) } });
        }
      }
      if (cur.remoteRev === null) await this.db.objects.delete(id);
      else await this.db.objects.update(id, { deleted: 1, dirty: 1, version: cur.version + 1 });
      return true;
    });
    if (removed) this.changed();
    return removed;
  }

  /** Objects that have the tag `tagId` in their tags field. */
  async taggedWith(tagId: string): Promise<YObject[]> {
    return this.db.objects
      .where('links')
      .equals(tagId)
      .filter((o) => !o.deleted && Array.isArray(o.props.tags) && o.props.tags.includes(tagId))
      .toArray();
  }

  /** The tag with this name (case-insensitive, leading # ignored), if any. */
  async findTag(name: string): Promise<YObject | undefined> {
    const wanted = normalizeTagName(name).toLowerCase();
    if (!wanted) return undefined;
    return this.db.objects
      .where('type')
      .equals('tag')
      .filter((t) => !t.deleted && t.title.toLowerCase() === wanted)
      .first();
  }

  /** The tag with this name, created if it doesn't exist yet. */
  async ensureTag(name: string): Promise<YObject> {
    const title = normalizeTagName(name);
    if (!title) throw new Error('Tag name is empty');
    return (await this.findTag(title)) ?? this.create('tag', title);
  }

  /** Delete the daily note `id` if it has no content. Returns whether it was deleted. */
  async removeIfEmptyDaily(id: string): Promise<boolean> {
    return this.removeIf(id, (cur) => !cur.deleted && isEmptyDaily(cur));
  }

  /** Delete every daily note without content, except `except`. Returns how many were deleted. */
  async removeEmptyDailies(except?: string): Promise<number> {
    const empty = await this.db.objects
      .where('type')
      .equals('daily')
      .filter((o) => !o.deleted && o.id !== except && isEmptyDaily(o))
      .primaryKeys();
    let n = 0;
    for (const id of empty) if (await this.removeIfEmptyDaily(id)) n++;
    return n;
  }

  /** The daily note for a date (YYYY-MM-DD), created on first access. */
  async daily(date: string): Promise<YObject> {
    const id = dailyId(date);
    const existing = await this.get(id);
    if (existing) return existing;
    return this.create('daily', formatDailyTitle(date), { id, props: { date } });
  }
}

const DAILY_ID = /^daily-(\d{4}-\d{2}-\d{2})$/;

/** The date of a daily note id (`daily-YYYY-MM-DD`), or undefined for other ids. */
export function dailyDate(id: string): string | undefined {
  return DAILY_ID.exec(id)?.[1];
}

/** A daily note has content once it has text, tags, or a title other than its date. */
export function isEmptyDaily(o: Pick<YObject, 'type' | 'title' | 'body' | 'props'>): boolean {
  if (o.type !== 'daily') return false;
  const tags = o.props.tags;
  const date = typeof o.props.date === 'string' ? o.props.date : '';
  return o.body.trim() === '' && !(Array.isArray(tags) && tags.length) && (o.title === '' || o.title === formatDailyTitle(date));
}

/** An unsaved daily note for a date: what a day's page shows until its first edit. */
export function virtualDaily(date: string): YObject {
  return { id: dailyId(date), type: 'daily', title: formatDailyTitle(date), created: '', updated: '', props: { date }, body: '' };
}

export function formatDailyTitle(date: string): string {
  const d = new Date(`${date}T12:00:00`);
  return d.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
}

export function todayISO(d = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
