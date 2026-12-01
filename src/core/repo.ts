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
    await this.db.objects.put(toStored(obj, { remoteRev: null, dirty: 1, version: 1 }));
    this.changed();
    return obj;
  }

  async update(id: string, patch: ObjectPatch): Promise<YObject | undefined> {
    let result: StoredObject | undefined;
    await this.db.transaction('rw', this.db.objects, async () => {
      const cur = await this.db.objects.get(id);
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
    // One transaction: e.g. a tag and its removal from every object happen together or not at all.
    const removed = await this.db.transaction('rw', this.db.objects, async () => {
      const cur = await this.db.objects.get(id);
      if (!cur) return false;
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

  /** The daily note for a date (YYYY-MM-DD), created on first access. */
  async daily(date: string): Promise<YObject> {
    const id = dailyId(date);
    const existing = await this.get(id);
    if (existing) return existing;
    return this.create('daily', formatDailyTitle(date), { id, props: { date } });
  }
}

export function formatDailyTitle(date: string): string {
  const d = new Date(`${date}T12:00:00`);
  return d.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
}

export function todayISO(d = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
