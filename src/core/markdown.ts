/** Object <-> file ("YAML front matter + Markdown body") serialization. */
import { parse as parseYaml, stringify as stringifyYaml } from 'yaml';
import { typeForFolder, type PropValue, type YObject } from './types';

const FRONT_MATTER = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/;
const RESERVED = ['id', 'type', 'title', 'created', 'updated'] as const;
/** Keys that would reach JavaScript object internals; files are untrusted input. */
const UNSAFE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

export function serializeObject(obj: YObject): string {
  const head: Record<string, unknown> = {
    id: obj.id,
    type: obj.type,
    title: obj.title,
    created: obj.created,
    updated: obj.updated,
  };
  for (const [k, v] of Object.entries(obj.props)) {
    if (v === null || v === '' || (Array.isArray(v) && v.length === 0)) continue;
    if ((RESERVED as readonly string[]).includes(k)) continue;
    head[k] = v;
  }
  const yaml = stringifyYaml(head, { lineWidth: 0 }).trimEnd();
  const body = obj.body.replace(/^\n+/, '');
  return `---\n${yaml}\n---\n${body}${body.endsWith('\n') || body === '' ? '' : '\n'}`;
}

function toPropValue(v: unknown): PropValue {
  if (v === null || v === undefined) return null;
  if (Array.isArray(v)) return v.filter((x) => x !== null && x !== undefined).map(String);
  if (v instanceof Date) return v.toISOString();
  return String(v);
}

/**
 * Parse a file. `path` is used as a fallback for files created outside yanota
 * (no front matter): type comes from the folder, id and title from the file name.
 */
export function parseObject(content: string, path: string): YObject {
  const m = FRONT_MATTER.exec(content);
  let head: Record<string, unknown> = {};
  let body = content;
  if (m) {
    const parsed = parseYaml(m[1]);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) head = parsed as Record<string, unknown>;
    body = content.slice(m[0].length);
  }

  const parts = path.split('/');
  const fileStem = parts[parts.length - 1].replace(/\.md$/i, '');
  const folderType = parts.length > 1 ? typeForFolder(parts[0])?.name : undefined;
  const type = String(head.type ?? folderType ?? 'note');

  let title = head.title != null ? String(head.title) : '';
  if (!title) {
    const h1 = /^#\s+(.+)$/m.exec(body);
    title = h1 ? h1[1].trim() : fileStem;
  }

  const props: Record<string, PropValue> = {};
  for (const [k, v] of Object.entries(head)) {
    if ((RESERVED as readonly string[]).includes(k) || UNSAFE_KEYS.has(k)) continue;
    props[k] = toPropValue(v);
  }

  let id = head.id != null ? String(head.id) : '';
  if (!id) {
    if (type === 'daily' && /^\d{4}-\d{2}-\d{2}$/.test(fileStem)) {
      id = `daily-${fileStem}`;
      props.date ??= fileStem;
    } else {
      // Derived from the path so every device computes the same id; restricted to the
      // characters allowed in `yanota:` links.
      id = [...parts.slice(0, -1), fileStem].join('-').replace(/[^A-Za-z0-9_-]+/g, '-');
    }
  }

  const now = new Date().toISOString();
  return {
    id,
    type,
    title,
    created: head.created != null ? String(head.created) : now,
    updated: head.updated != null ? String(head.updated) : now,
    props,
    body,
  };
}
