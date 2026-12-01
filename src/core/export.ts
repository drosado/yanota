/** Export: every object as a Markdown file, laid out as in remote storage, packed into a zip. */
import { strToU8, zipSync } from 'fflate';
import { fromStored, type StoredObject } from './db';
import { serializeObject } from './markdown';

/**
 * The export's files, `path → Markdown`, for all objects that are not deleted. Paths are the
 * objects' storage paths; a path that differs from an earlier one only by case (which
 * case-insensitive file systems would merge) gets the object's id added to its file name.
 */
export function exportFiles(objects: StoredObject[]): Record<string, string> {
  const files: Record<string, string> = {};
  const taken = new Set<string>();
  // Code-point order, not localeCompare: the same export (and the same suffixed file) in every locale.
  for (const o of [...objects].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))) {
    if (o.deleted) continue;
    let path = o.path;
    for (let n = 1; taken.has(path.toLowerCase()); n++) path = o.path.replace(/(\.md)?$/i, `-${o.id}${n > 1 ? `-${n}` : ''}.md`);
    taken.add(path.toLowerCase());
    files[path] = serializeObject(fromStored(o));
  }
  return files;
}

/** A zip of `files`, with `date` as every entry's modification time. */
export function exportZip(files: Record<string, string>, date: Date = new Date()): Uint8Array {
  const entries: Record<string, [Uint8Array, { mtime: Date }]> = {};
  for (const [path, text] of Object.entries(files)) entries[path] = [strToU8(text), { mtime: date }];
  return zipSync(entries, { level: 6 });
}

/** `yanota-export-YYYY-MM-DD.zip` for the local date. */
export function exportFileName(date: Date = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `yanota-export-${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())}.zip`;
}
