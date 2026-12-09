/**
 * Object model and built-in type schemas.
 *
 * Schemas are plain data on purpose: user-defined types (Phase 3) will be the same
 * structure loaded from storage instead of this file.
 */

export type FieldKind =
  | 'text'
  | 'date' // YYYY-MM-DD
  | 'datetime' // ISO local "YYYY-MM-DDTHH:mm"
  | 'select'
  | 'ref' // id of another object
  | 'refs' // ids of other objects
  | 'tags' // ids of tag objects
  | 'email'
  | 'url';

export interface FieldDef {
  key: string;
  label: string;
  kind: FieldKind;
  /** For select fields: the stored values, in display order. */
  options?: string[];
  /** For select fields: how each value is shown (label, and a CSS colour for badges). */
  choices?: Record<string, { label: string; color?: string }>;
  /** For select fields: the value an unset field means; such a field offers no empty choice. */
  default?: string;
  /** For ref/refs fields: restrict to these object types. */
  refTypes?: string[];
  /** Hidden from the properties panel (still stored). */
  hidden?: boolean;
}

export interface TypeSchema {
  name: string;
  label: string;
  plural: string;
  /** Folder in remote storage. */
  folder: string;
  icon: string;
  color: string;
  fields: FieldDef[];
}

export type PropValue = string | string[] | null;

export interface YObject {
  id: string;
  type: string;
  title: string;
  created: string; // ISO timestamp
  updated: string; // ISO timestamp
  props: Record<string, PropValue>;
  /** Markdown body. */
  body: string;
}

/** Tag colors (name → CSS color). The name is what is stored in the tag's file. */
export const TAG_COLORS: Record<string, string> = {
  gray: '#6b7280',
  red: '#dc2626',
  orange: '#ea580c',
  yellow: '#ca8a04',
  green: '#16a34a',
  teal: '#0d9488',
  blue: '#2563eb',
  purple: '#9333ea',
  pink: '#db2777',
};

/**
 * Task states, in board order. Stored values are kept stable across versions (`todo`, `doing` and
 * `done` predate the others), so existing files keep their meaning.
 */
export const TASK_STATUSES = [
  { value: 'todo', label: 'To do', color: TAG_COLORS.red },
  { value: 'next', label: 'Next up', color: TAG_COLORS.yellow },
  { value: 'doing', label: 'In progress', color: TAG_COLORS.blue },
  { value: 'hold', label: 'On hold', color: TAG_COLORS.purple },
  { value: 'done', label: 'Done', color: TAG_COLORS.green },
] as const;

const TASK_STATUS_CHOICES = Object.fromEntries(TASK_STATUSES.map((s) => [s.value, { label: s.label, color: s.color }]));

/** A task's status: `todo` when unset. */
export function taskStatus(props: Record<string, PropValue>): string {
  return typeof props.status === 'string' && props.status ? props.status : 'todo';
}

/** Label of a select value (the value itself when the field defines no label for it). */
export function choiceLabel(field: FieldDef, value: string): string {
  return field.choices?.[value]?.label ?? value;
}

/** The tags field: ids of tag objects. */
export const TAGS_FIELD: FieldDef = { key: 'tags', label: 'Tags', kind: 'tags', refTypes: ['tag'] };

export const BUILTIN_TYPES: TypeSchema[] = [
  {
    name: 'note',
    label: 'Note',
    plural: 'Notes',
    folder: 'notes',
    icon: '📝',
    color: '#5b8def',
    fields: [
      { key: 'notebook', label: 'Notebook', kind: 'ref', refTypes: ['notebook'] },
    ],
  },
  {
    name: 'notebook',
    label: 'Notebook',
    plural: 'Notebooks',
    folder: 'notebooks',
    icon: '📒',
    color: '#c78b2a',
    fields: [{ key: 'description', label: 'Description', kind: 'text' }],
  },
  {
    name: 'daily',
    label: 'Daily note',
    plural: 'Daily notes',
    folder: 'daily',
    icon: '📅',
    color: '#8a63d2',
    fields: [{ key: 'date', label: 'Date', kind: 'date', hidden: true }],
  },
  {
    name: 'task',
    label: 'Task',
    plural: 'Tasks',
    folder: 'tasks',
    icon: '✅',
    color: '#2fa36b',
    fields: [
      { key: 'status', label: 'Status', kind: 'select', options: TASK_STATUSES.map((s) => s.value), choices: TASK_STATUS_CHOICES, default: 'todo' },
      { key: 'priority', label: 'Priority', kind: 'select', options: ['low', 'medium', 'high'] },
      { key: 'due', label: 'Due', kind: 'date' },
      { key: 'project', label: 'Project', kind: 'ref', refTypes: ['project'] },
      { key: 'assignee', label: 'Assignee', kind: 'ref', refTypes: ['person'] },
    ],
  },
  {
    name: 'meeting',
    label: 'Meeting',
    plural: 'Meetings',
    folder: 'meetings',
    icon: '🤝',
    color: '#d2554a',
    fields: [
      { key: 'start', label: 'Start', kind: 'datetime' },
      { key: 'end', label: 'End', kind: 'datetime' },
      { key: 'location', label: 'Location', kind: 'text' },
      { key: 'attendees', label: 'Attendees', kind: 'refs', refTypes: ['person'] },
      { key: 'project', label: 'Project', kind: 'ref', refTypes: ['project'] },
      // Where the meeting was last pushed to Google Calendar, and a hash of what was pushed.
      { key: 'gcalEventId', label: 'Google Calendar event', kind: 'text', hidden: true },
      { key: 'gcalAccount', label: 'Google account', kind: 'text', hidden: true },
      { key: 'gcalCalendar', label: 'Google calendar', kind: 'text', hidden: true },
      { key: 'gcalHash', label: 'Google Calendar version', kind: 'text', hidden: true },
    ],
  },
  {
    name: 'project',
    label: 'Project',
    plural: 'Projects',
    folder: 'projects',
    icon: '🚀',
    color: '#d24a9a',
    fields: [
      { key: 'status', label: 'Status', kind: 'select', options: ['planned', 'active', 'paused', 'done'] },
      { key: 'start', label: 'Start', kind: 'date' },
      { key: 'due', label: 'Due', kind: 'date' },
    ],
  },
  {
    name: 'person',
    label: 'Person',
    plural: 'People',
    folder: 'people',
    icon: '👤',
    color: '#2a9fc7',
    fields: [
      { key: 'email', label: 'Email', kind: 'email' },
      { key: 'phone', label: 'Phone', kind: 'text' },
      { key: 'organization', label: 'Organization', kind: 'text' },
      { key: 'role', label: 'Role', kind: 'text' },
    ],
  },
  {
    name: 'tag',
    label: 'Tag',
    plural: 'Tags',
    folder: 'tags',
    icon: '🏷️',
    color: '#6b7280',
    fields: [
      { key: 'color', label: 'Color', kind: 'select', options: Object.keys(TAG_COLORS) },
      { key: 'description', label: 'Description', kind: 'text' },
    ],
  },
];

// Every object type except tags themselves can be tagged.
for (const t of BUILTIN_TYPES) if (t.name !== 'tag') t.fields.push(TAGS_FIELD);

const byName = new Map(BUILTIN_TYPES.map((t) => [t.name, t]));
const byFolder = new Map(BUILTIN_TYPES.map((t) => [t.folder, t]));

const FALLBACK: TypeSchema = {
  name: 'unknown',
  label: 'Object',
  plural: 'Objects',
  folder: 'other',
  icon: '◻️',
  color: '#888',
  fields: [],
};

export function getType(name: string): TypeSchema {
  return byName.get(name) ?? { ...FALLBACK, name, label: name, folder: name };
}

export function typeForFolder(folder: string): TypeSchema | undefined {
  return byFolder.get(folder);
}

/** Default props for a freshly created object of a type. */
export function defaultProps(type: string): Record<string, PropValue> {
  switch (type) {
    case 'task':
      return { status: 'todo' };
    case 'project':
      return { status: 'active' };
    default:
      return {};
  }
}

/** Remote path of an object (relative to the storage root). */
export function objectPath(obj: Pick<YObject, 'id' | 'type' | 'props'>): string {
  const t = getType(obj.type);
  if (obj.type === 'daily' && typeof obj.props.date === 'string') {
    return `${t.folder}/${obj.props.date}.md`;
  }
  return `${t.folder}/${obj.id}.md`;
}

export const dailyId = (date: string) => `daily-${date}`;

/** "  #Deep   Work " → "Deep Work". */
export function normalizeTagName(name: string): string {
  return name.trim().replace(/^#+\s*/, '').replace(/\s+/g, ' ');
}

/** Stable default color for a new tag, derived from its name. */
export function defaultTagColor(name: string): string {
  const keys = Object.keys(TAG_COLORS).filter((k) => k !== 'gray');
  let h = 0;
  for (const c of name.toLowerCase()) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return keys[h % keys.length];
}

export function tagColor(color: unknown): string {
  return (typeof color === 'string' && TAG_COLORS[color]) || TAG_COLORS.gray;
}
