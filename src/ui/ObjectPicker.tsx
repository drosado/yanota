/** Modal search over all objects, with "create new <type>" options. Used as quick switcher and link/ref picker. */
import { useEffect, useMemo, useState } from 'react';
import { repo } from '../app';
import { BUILTIN_TYPES, getType, type YObject } from '../core/types';
import { useObjects } from './common';

interface Props {
  onPick: (obj: YObject) => void;
  onClose: () => void;
  /** Restrict results and creatable types. */
  types?: string[];
  placeholder?: string;
  initialQuery?: string;
}

const CREATABLE = BUILTIN_TYPES.filter((t) => t.name !== 'daily').map((t) => t.name);

export function ObjectPicker({ onPick, onClose, types, placeholder, initialQuery = '' }: Props) {
  const [q, setQ] = useState(initialQuery);
  const [sel, setSel] = useState(0);
  const all = useObjects(types);

  // Escape closes the picker wherever focus is (not only in the search box).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const results = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return (all ?? [])
      .filter((o) => !needle || o.title.toLowerCase().includes(needle))
      .sort((a, b) => {
        // Prefix matches first, then most recently updated.
        const ap = a.title.toLowerCase().startsWith(needle) ? 0 : 1;
        const bp = b.title.toLowerCase().startsWith(needle) ? 0 : 1;
        return ap - bp || b.updated.localeCompare(a.updated);
      })
      .slice(0, 30);
  }, [all, q]);

  const createTypes = (types ?? CREATABLE).filter((t) => CREATABLE.includes(t));
  const options: { label: React.ReactNode; run: () => void }[] = [
    ...results.map((o) => ({
      label: (
        <>
          <span className="picker-icon">{getType(o.type).icon}</span>
          <span className="picker-title">{o.title || 'Untitled'}</span>
          <span className="picker-type">{getType(o.type).label}</span>
        </>
      ),
      run: () => onPick(o),
    })),
    ...(q.trim()
      ? createTypes.map((t) => ({
          label: (
            <>
              <span className="picker-icon">＋</span>
              <span className="picker-title">
                Create {getType(t).label.toLowerCase()} “{q.trim()}”
              </span>
            </>
          ),
          run: async () => onPick(t === 'tag' ? await repo.ensureTag(q) : await repo.create(t, q.trim())),
        }))
      : []),
  ];

  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setSel((s) => Math.min(s + 1, options.length - 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setSel((s) => Math.max(s - 1, 0));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      options[Math.min(sel, options.length - 1)]?.run();
    }
  };

  return (
    <div className="modal-backdrop" onMouseDown={onClose}>
      <div className="picker" onMouseDown={(e) => e.stopPropagation()}>
        <input
          autoFocus
          value={q}
          placeholder={placeholder ?? 'Search…'}
          onChange={(e) => {
            setQ(e.target.value);
            setSel(0);
          }}
          onKeyDown={onKey}
        />
        <ul>
          {options.map((o, i) => (
            <li key={i} className={i === sel ? 'active' : ''} onMouseEnter={() => setSel(i)} onClick={o.run}>
              {o.label}
            </li>
          ))}
          {options.length === 0 && <li className="empty">Type to search or create</li>}
        </ul>
      </div>
    </div>
  );
}
