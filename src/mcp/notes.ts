/** Read-only queries over a snapshot of the remote files: what the MCP tools return. */
import { extractLinks } from '../core/links';
import { parseObject } from '../core/markdown';
import { RESERVED_PATHS } from '../core/preferencesFile';
import { getType, taskStatus, type YObject } from '../core/types';

export interface ObjectSummary {
  id: string;
  type: string;
  title: string;
  updated: string;
  tags?: string[];
  /** Type-specific fields worth seeing in a list (status, due, start…), with references as titles. */
  fields?: Record<string, string | string[]>;
  snippet?: string;
}

export interface ListFilter {
  type?: string;
  /** Tag name, case-insensitive. */
  tag?: string;
  limit?: number;
}

const SUMMARY_FIELDS: Record<string, string[]> = {
  task: ['status', 'priority', 'due', 'project'],
  meeting: ['start', 'end', 'location'],
  project: ['status', 'start', 'due'],
  person: ['organization', 'role', 'email'],
  daily: ['date'],
};

const DEFAULT_LIMIT = 50;

export class NoteIndex {
  readonly objects: YObject[];
  private byId = new Map<string, YObject>();
  private backlinks = new Map<string, Set<string>>();
  private tagIdByName = new Map<string, string>();

  /** @param files storage path → file content; yanota's own settings files are skipped. */
  constructor(files: Iterable<[string, string]>) {
    const objects: YObject[] = [];
    for (const [path, content] of files) {
      if (RESERVED_PATHS.includes(path.toLowerCase())) continue;
      try {
        objects.push(parseObject(content, path));
      } catch {
        // Unreadable front matter: the file is left out, as the app leaves it unparsed.
      }
    }
    this.objects = objects;
    for (const o of objects) this.byId.set(o.id, o);
    for (const o of objects) {
      for (const to of extractLinks(o)) {
        if (!this.backlinks.has(to)) this.backlinks.set(to, new Set());
        this.backlinks.get(to)!.add(o.id);
      }
      if (o.type === 'tag') this.tagIdByName.set(o.title.toLowerCase(), o.id);
    }
  }

  get(id: string): YObject | undefined {
    return this.byId.get(id);
  }

  private titleOf(id: string): string {
    return this.byId.get(id)?.title ?? id;
  }

  private tagNames(o: YObject): string[] {
    const v = o.props.tags;
    return Array.isArray(v) ? v.map((id) => this.titleOf(id)) : [];
  }

  /** Field values for display: references become titles, select values stay as stored. */
  private displayFields(o: YObject, keys: string[]): Record<string, string | string[]> {
    const out: Record<string, string | string[]> = {};
    const fields = getType(o.type).fields;
    for (const key of keys) {
      const f = fields.find((x) => x.key === key);
      const v = key === 'status' && o.type === 'task' ? taskStatus(o.props) : o.props[key];
      if (v === null || v === undefined || v === '' || (Array.isArray(v) && !v.length)) continue;
      if (f?.kind === 'ref' && typeof v === 'string') out[key] = this.titleOf(v);
      else if ((f?.kind === 'refs' || f?.kind === 'tags') && Array.isArray(v)) out[key] = v.map((id) => this.titleOf(id));
      else out[key] = v;
    }
    return out;
  }

  summary(o: YObject, snippet?: string): ObjectSummary {
    const tags = this.tagNames(o);
    const fields = this.displayFields(o, SUMMARY_FIELDS[o.type] ?? []);
    return {
      id: o.id,
      type: o.type,
      title: o.title,
      updated: o.updated,
      ...(tags.length ? { tags } : {}),
      ...(Object.keys(fields).length ? { fields } : {}),
      ...(snippet ? { snippet } : {}),
    };
  }

  private matches(o: YObject, f: ListFilter): boolean {
    if (f.type && o.type !== f.type) return false;
    if (f.tag) {
      const tagId = this.tagIdByName.get(f.tag.trim().replace(/^#/, '').toLowerCase());
      const tags = o.props.tags;
      if (!tagId || !Array.isArray(tags) || !tags.includes(tagId)) return false;
    }
    return true;
  }

  /** Objects matching the filter, most recently updated first. */
  list(f: ListFilter = {}): ObjectSummary[] {
    return this.objects
      .filter((o) => this.matches(o, f))
      .sort((a, b) => b.updated.localeCompare(a.updated))
      .slice(0, f.limit ?? DEFAULT_LIMIT)
      .map((o) => this.summary(o));
  }

  /**
   * Objects containing every word of `query` (case-insensitive) in their title, body or text
   * fields. Title matches come first, then the most recently updated.
   */
  search(query: string, f: ListFilter = {}): ObjectSummary[] {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length) return [];
    const hits: { o: YObject; inTitle: boolean; snippet: string }[] = [];
    for (const o of this.objects) {
      if (!this.matches(o, f)) continue;
      const title = o.title.toLowerCase();
      const hidden = new Set(getType(o.type).fields.filter((x) => x.hidden).map((x) => x.key));
      const shown = Object.entries(o.props).filter(([k]) => !hidden.has(k)).map(([, v]) => v);
      const text = [o.body, ...shown.flat().filter((v): v is string => typeof v === 'string')].join('\n');
      const lower = text.toLowerCase();
      if (!words.every((w) => title.includes(w) || lower.includes(w))) continue;
      hits.push({ o, inTitle: words.every((w) => title.includes(w)), snippet: snippetOf(o.body, words) });
    }
    hits.sort((a, b) => Number(b.inTitle) - Number(a.inTitle) || b.o.updated.localeCompare(a.o.updated));
    return hits.slice(0, f.limit ?? DEFAULT_LIMIT).map((h) => this.summary(h.o, h.snippet));
  }

  /** Tasks, those not done unless `status` is given; by due date, undated last. */
  tasks(f: ListFilter & { status?: string; dueBefore?: string; dueAfter?: string } = {}): ObjectSummary[] {
    return this.objects
      .filter((o) => o.type === 'task' && this.matches(o, f))
      .filter((o) => (f.status ? taskStatus(o.props) === f.status : taskStatus(o.props) !== 'done'))
      .filter((o) => {
        const due = typeof o.props.due === 'string' ? o.props.due : '';
        if (f.dueBefore && (!due || due > f.dueBefore)) return false;
        if (f.dueAfter && (!due || due < f.dueAfter)) return false;
        return true;
      })
      .sort((a, b) => dueKey(a).localeCompare(dueKey(b)) || a.title.localeCompare(b.title))
      .slice(0, f.limit ?? DEFAULT_LIMIT)
      .map((o) => this.summary(o));
  }

  /** Meetings starting, tasks and projects due, and daily notes dated from `from` to `to` (YYYY-MM-DD, inclusive), by date. */
  agenda(from: string, to: string): (ObjectSummary & { date: string })[] {
    const out: (ObjectSummary & { date: string })[] = [];
    for (const o of this.objects) {
      const raw = o.type === 'meeting' ? o.props.start : o.type === 'task' || o.type === 'project' ? o.props.due : o.type === 'daily' ? o.props.date : null;
      if (typeof raw !== 'string' || !raw) continue;
      const day = raw.slice(0, 10);
      if (day < from || day > to) continue;
      out.push({ date: raw, ...this.summary(o) });
    }
    return out.sort((a, b) => a.date.localeCompare(b.date) || a.title.localeCompare(b.title));
  }

  /**
   * One object in full: its fields (references as `Title (id)`), body, and the objects linking to it.
   * Undefined for an unknown id.
   */
  read(id: string): { summary: ObjectSummary; fields: Record<string, string | string[]>; body: string; backlinks: ObjectSummary[] } | undefined {
    const o = this.byId.get(id);
    if (!o) return undefined;
    const fields: Record<string, string | string[]> = {};
    const defs = getType(o.type).fields;
    const withId = (ref: string) => (this.byId.has(ref) ? `${this.titleOf(ref)} (${ref})` : ref);
    for (const [key, v] of Object.entries(o.props)) {
      const f = defs.find((x) => x.key === key);
      if (f?.hidden || v === null || v === '' || (Array.isArray(v) && !v.length)) continue;
      if (f?.kind === 'ref' && typeof v === 'string') fields[key] = withId(v);
      else if ((f?.kind === 'refs' || f?.kind === 'tags') && Array.isArray(v)) fields[key] = v.map(withId);
      else fields[key] = v;
    }
    const backlinks = [...(this.backlinks.get(id) ?? [])]
      .map((b) => this.byId.get(b))
      .filter((b): b is YObject => !!b)
      .sort((a, b) => b.updated.localeCompare(a.updated))
      .map((b) => this.summary(b));
    return { summary: this.summary(o), fields, body: o.body, backlinks };
  }
}

const dueKey = (o: YObject) => (typeof o.props.due === 'string' && o.props.due ? o.props.due : '9999');

/** About 160 characters of `body` around the first word found, on one line. */
function snippetOf(body: string, words: string[]): string {
  const flat = body.replace(/\s+/g, ' ').trim();
  const lower = flat.toLowerCase();
  const at = Math.min(...words.map((w) => lower.indexOf(w)).filter((i) => i >= 0));
  if (!Number.isFinite(at)) return flat.slice(0, 160);
  const start = Math.max(0, at - 60);
  return (start > 0 ? '…' : '') + flat.slice(start, start + 160) + (start + 160 < flat.length ? '…' : '');
}
