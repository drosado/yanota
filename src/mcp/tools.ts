/** The MCP tools: read-only access to the notes through a `NoteIndex`. */
import { BUILTIN_TYPES } from '../core/types';
import type { NoteIndex, ObjectSummary } from './notes';
import type { Tool } from './protocol';

const TYPES = BUILTIN_TYPES.map((t) => t.name);
const DATE = /^\d{4}-\d{2}-\d{2}$/;

const typeArg = { type: 'string', enum: TYPES, description: 'Only objects of this type.' };
const tagArg = { type: 'string', description: 'Only objects with this tag (tag name, case-insensitive).' };
const limitArg = { type: 'integer', minimum: 1, maximum: 500, description: 'Maximum number of results (default 50).' };
const dateArg = (description: string) => ({ type: 'string', pattern: DATE.source, description });

function str(args: Record<string, unknown>, key: string, required = false): string | undefined {
  const v = args[key];
  if (v === undefined || v === null || v === '') {
    if (required) throw new Error(`Missing argument: ${key}`);
    return undefined;
  }
  if (typeof v !== 'string') throw new Error(`Argument ${key} must be a string`);
  return v;
}

function date(args: Record<string, unknown>, key: string, required = false): string | undefined {
  const v = str(args, key, required);
  if (v !== undefined && !DATE.test(v)) throw new Error(`Argument ${key} must be a date (YYYY-MM-DD)`);
  return v;
}

function limit(args: Record<string, unknown>): number | undefined {
  const v = args.limit;
  if (v === undefined || v === null) return undefined;
  if (typeof v !== 'number' || !Number.isInteger(v) || v < 1) throw new Error('Argument limit must be a positive integer');
  return Math.min(v, 500);
}

const json = (v: unknown) => JSON.stringify(v, null, 2);

function listing(items: (ObjectSummary & { date?: string })[], empty: string): string {
  return items.length ? json(items) : empty;
}

/**
 * @param index returns the current index, refreshed from storage as needed; called once per tool call.
 * @param objectUrl the address of an object in the yanota app.
 */
export function yanotaTools(index: () => Promise<NoteIndex>, objectUrl: (id: string) => string): Tool[] {
  return [
    {
      name: 'search',
      description:
        'Full-text search of yanota objects (notes, tasks, meetings, projects, people, daily notes, notebooks, tags). ' +
        'Returns objects containing every word of the query in their title, body or fields, title matches first, with a snippet.',
      inputSchema: { type: 'object', properties: { query: { type: 'string', description: 'Words to search for.' }, type: typeArg, tag: tagArg, limit: limitArg }, required: ['query'] },
      async call(args) {
        const query = str(args, 'query', true)!;
        const items = (await index()).search(query, { type: str(args, 'type'), tag: str(args, 'tag'), limit: limit(args) });
        return listing(items, `No objects match "${query}".`);
      },
    },
    {
      name: 'list_objects',
      description: 'Lists yanota objects, most recently updated first, optionally of one type and/or with one tag.',
      inputSchema: { type: 'object', properties: { type: typeArg, tag: tagArg, limit: limitArg } },
      async call(args) {
        return listing((await index()).list({ type: str(args, 'type'), tag: str(args, 'tag'), limit: limit(args) }), 'No objects found.');
      },
    },
    {
      name: 'read_object',
      description:
        'Reads one object in full: fields, Markdown body and the objects that link to it. ' +
        'Links in bodies look like [label](yanota:<id>); pass that id here to follow them. Daily notes have ids like daily-2026-12-10.',
      inputSchema: { type: 'object', properties: { id: { type: 'string', description: 'Object id.' } }, required: ['id'] },
      async call(args) {
        const id = str(args, 'id', true)!;
        const o = (await index()).read(id);
        if (!o) throw new Error(`No object with id ${id}`);
        const { summary, fields, body, backlinks } = o;
        const head = { id: summary.id, type: summary.type, title: summary.title, updated: summary.updated, url: objectUrl(summary.id), fields };
        return `${json(head)}\n\n--- body ---\n${body.trim() || '(empty)'}\n\n--- linked from ---\n${backlinks.length ? json(backlinks) : '(nothing)'}`;
      },
    },
    {
      name: 'list_tasks',
      description:
        'Lists tasks by due date (undated last). Without status, returns every task that is not done. ' +
        'Statuses: todo, next, doing, hold, done.',
      inputSchema: {
        type: 'object',
        properties: {
          status: { type: 'string', enum: ['todo', 'next', 'doing', 'hold', 'done'] },
          due_before: dateArg('Only tasks due on or before this date.'),
          due_after: dateArg('Only tasks due on or after this date.'),
          tag: tagArg,
          limit: limitArg,
        },
      },
      async call(args) {
        const items = (await index()).tasks({
          status: str(args, 'status'),
          dueBefore: date(args, 'due_before'),
          dueAfter: date(args, 'due_after'),
          tag: str(args, 'tag'),
          limit: limit(args),
        });
        return listing(items, 'No matching tasks.');
      },
    },
    {
      name: 'agenda',
      description: 'Meetings, tasks and projects due, and daily notes from one date to another (inclusive), in date order.',
      inputSchema: { type: 'object', properties: { from: dateArg('First day (YYYY-MM-DD).'), to: dateArg('Last day (YYYY-MM-DD).') }, required: ['from', 'to'] },
      async call(args) {
        const from = date(args, 'from', true)!;
        const to = date(args, 'to', true)!;
        if (to < from) throw new Error('to is before from');
        return listing((await index()).agenda(from, to), `Nothing between ${from} and ${to}.`);
      },
    },
  ];
}
