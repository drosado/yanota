import { useEffect, useRef, useState } from 'react';
import { repo } from '../app';
import { choiceLabel, getType, normalizeTagName, type FieldDef, type PropValue, type YObject } from '../core/types';
import { ObjectChip, TagPill, useObjects, useObjectsById } from './common';
import { ObjectPicker } from './ObjectPicker';

export function PropertiesPanel({ obj }: { obj: YObject }) {
  const fields = getType(obj.type).fields.filter((f) => !f.hidden);
  if (fields.length === 0) return null;
  const set = (key: string, value: PropValue) => repo.update(obj.id, { props: { [key]: value } });
  return (
    <div className="props">
      {fields.map((f) => (
        <div className="prop" key={f.key}>
          <label>{f.label}</label>
          <div className="prop-value">
            <FieldEditor field={f} value={obj.props[f.key] ?? null} onChange={(v) => set(f.key, v)} />
          </div>
        </div>
      ))}
    </div>
  );
}

function FieldEditor({ field, value, onChange }: { field: FieldDef; value: PropValue; onChange: (v: PropValue) => void }) {
  const str = typeof value === 'string' ? value : '';
  switch (field.kind) {
    case 'select': {
      const current = str || field.default || '';
      const color = field.choices?.[current]?.color;
      const options = field.options ?? [];
      return (
        <span className="select-field">
          {color && <span className="status-dot" style={{ background: color }} aria-hidden />}
          <select value={current} onChange={(e) => onChange(e.target.value || null)} aria-label={field.label}>
            {field.default === undefined && <option value="">—</option>}
            {options.map((o) => (
              <option key={o} value={o}>
                {choiceLabel(field, o)}
              </option>
            ))}
            {/* A value from a file that this field does not list stays visible and selectable. */}
            {current && !options.includes(current) && <option value={current}>{current}</option>}
          </select>
        </span>
      );
    }
    case 'date':
      return <input type="date" value={str} onChange={(e) => onChange(e.target.value || null)} />;
    case 'datetime':
      return <input type="datetime-local" value={str.slice(0, 16)} onChange={(e) => onChange(e.target.value || null)} />;
    case 'ref':
      return <RefsEditor field={field} ids={str ? [str] : []} single onChange={(ids) => onChange(ids[0] ?? null)} />;
    case 'refs':
      return <RefsEditor field={field} ids={Array.isArray(value) ? value : []} onChange={(ids) => onChange(ids)} />;
    case 'tags':
      return <TagsEditor ids={Array.isArray(value) ? value : []} onChange={onChange} />;
    default:
      return (
        <TextInput
          value={str}
          type={field.kind === 'email' ? 'email' : field.kind === 'url' ? 'url' : 'text'}
          placeholder="Empty"
          onCommit={(v) => onChange(v.trim() || null)}
        />
      );
  }
}

/** Text input that saves on blur / Enter (not on every keystroke). */
function TextInput({ value, onCommit, ...rest }: { value: string; onCommit: (v: string) => void } & Omit<React.InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'>) {
  const [v, setV] = useState(value);
  const editing = useRef(false);
  // Follow outside changes (saves, sync), but never overwrite what the user is typing.
  useEffect(() => {
    if (!editing.current) setV(value);
  }, [value]);
  return (
    <input
      {...rest}
      value={v}
      onFocus={() => (editing.current = true)}
      onChange={(e) => setV(e.target.value)}
      onBlur={() => {
        editing.current = false;
        if (v !== value) onCommit(v);
      }}
      onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
    />
  );
}

function RefsEditor({ field, ids, single, onChange }: { field: FieldDef; ids: string[]; single?: boolean; onChange: (ids: string[]) => void }) {
  const [picking, setPicking] = useState(false);
  const objs = useObjectsById(ids);
  return (
    <div className="refs">
      {ids.map((id) => {
        const o = objs.get(id);
        return (
          <ObjectChip
            key={id}
            obj={o ?? { id, type: field.refTypes?.[0] ?? 'note', title: '(missing)' }}
            onRemove={() => onChange(ids.filter((x) => x !== id))}
          />
        );
      })}
      {(!single || ids.length === 0) && (
        <button className="link-btn" onClick={() => setPicking(true)}>
          ＋ {single ? 'Set' : 'Add'}
        </button>
      )}
      {picking && (
        <ObjectPicker
          types={field.refTypes}
          placeholder={`Choose ${field.label.toLowerCase()}…`}
          onClose={() => setPicking(false)}
          onPick={(o) => {
            setPicking(false);
            onChange(single ? [o.id] : [...new Set([...ids, o.id])]);
          }}
        />
      )}
    </div>
  );
}

/**
 * Tags: pills + an input with suggestions. Enter adds the highlighted suggestion, or
 * creates the tag when no tag has that name yet. Backspace on an empty input removes the last tag.
 */
function TagsEditor({ ids, onChange }: { ids: string[]; onChange: (ids: string[]) => void }) {
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const [sel, setSel] = useState(0);
  const selected = useObjectsById(ids);
  const allTags = useObjects(['tag']) ?? [];

  const name = normalizeTagName(q);
  const needle = name.toLowerCase();
  const suggestions = allTags
    .filter((t) => !ids.includes(t.id) && t.title.toLowerCase().includes(needle))
    .sort((a, b) => Number(!a.title.toLowerCase().startsWith(needle)) - Number(!b.title.toLowerCase().startsWith(needle)) || a.title.localeCompare(b.title))
    .slice(0, 8);
  const exists = allTags.some((t) => t.title.toLowerCase() === needle);
  const options: { key: string; label: React.ReactNode; run: () => Promise<void> | void }[] = [
    ...suggestions.map((t) => ({ key: t.id, label: <TagPill tag={t} />, run: () => add(t.id) })),
    ...(name && !exists ? [{ key: 'create', label: <>Create tag “#{name}”</>, run: async () => add((await repo.ensureTag(name)).id) }] : []),
  ];

  function add(id: string) {
    if (!ids.includes(id)) onChange([...ids, id]);
    setQ('');
    setSel(0);
  }

  const onKey = async (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      const exact = allTags.find((t) => t.title.toLowerCase() === needle);
      if (exact && !sel) add(exact.id); // typing an existing name exactly picks it
      else await options[Math.min(sel, options.length - 1)]?.run();
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      setSel((s) => Math.min(s + 1, options.length - 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setSel((s) => Math.max(s - 1, 0));
    } else if (e.key === 'Backspace' && q === '' && ids.length) {
      onChange(ids.slice(0, -1));
    } else if (e.key === 'Escape') {
      setQ('');
      (e.target as HTMLInputElement).blur();
    }
  };

  return (
    <div className="tags-editor">
      {ids.map((id) => {
        const t = selected.get(id);
        const remove = () => onChange(ids.filter((x) => x !== id));
        return t ? (
          <TagPill key={id} tag={t} onRemove={remove} />
        ) : (
          <span key={id} className="tag-pill missing" title="This tag no longer exists">
            #{id}
            <button className="chip-x" onClick={remove} title={`Remove tag ${id}`}>
              ×
            </button>
          </span>
        );
      })}
      <div className="tags-input">
        <input
          value={q}
          placeholder={ids.length ? 'Add tag…' : 'Add a tag…'}
          aria-label="Add tag"
          onChange={(e) => {
            setQ(e.target.value);
            setSel(0);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          onBlur={() => setOpen(false)}
          onKeyDown={onKey}
        />
        {open && options.length > 0 && (
          <ul className="tags-suggest" role="listbox">
            {options.map((o, i) => (
              <li
                key={o.key}
                role="option"
                aria-selected={i === sel}
                className={i === sel ? 'active' : ''}
                onMouseEnter={() => setSel(i)}
                // mousedown, not click: the input's blur would close the list first
                onMouseDown={(e) => {
                  e.preventDefault();
                  void o.run();
                }}
              >
                {o.label}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
