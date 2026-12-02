import { EDITOR_WIDTHS, FONT_SIZE, FONTS, PALETTES, THEMES, type FontId, type Preferences } from '../core/preferences';
import { useSyncStatus } from '../app';
import { preferences, preferencesSync, usePreferences, usePreferencesSync } from './preferences';

const THEME_LABELS: Record<Preferences['theme'], string> = { system: 'System', light: 'Light', dark: 'Dark' };
const PALETTE_LABELS: Record<Preferences['palette'], string> = { default: 'Default', sepia: 'Sepia', nord: 'Nord' };
const WIDTH_LABELS: Record<Preferences['editorWidth'], string> = { narrow: 'Narrow', normal: 'Normal', wide: 'Wide' };

/**
 * Keyboard behaviour of a radio group: one Tab stop (the checked option), and arrow keys, Home and
 * End move to and select another option.
 */
function radioKeys<T extends string>(values: readonly T[], value: T, onChange: (v: T) => void) {
  return (e: React.KeyboardEvent<HTMLElement>) => {
    const i = values.indexOf(value);
    const next =
      e.key === 'ArrowRight' || e.key === 'ArrowDown'
        ? (i + 1) % values.length
        : e.key === 'ArrowLeft' || e.key === 'ArrowUp'
          ? (i - 1 + values.length) % values.length
          : e.key === 'Home'
            ? 0
            : e.key === 'End'
              ? values.length - 1
              : -1;
    if (next < 0) return;
    e.preventDefault();
    onChange(values[next]);
    (e.currentTarget.querySelectorAll('[role="radio"]')[next] as HTMLElement | undefined)?.focus();
  };
}

/** A row of mutually exclusive buttons. */
function Choice<T extends string>({ label, values, labels, value, onChange }: { label: string; values: readonly T[]; labels: Record<T, string>; value: T; onChange: (v: T) => void }) {
  return (
    <div className="segmented" role="radiogroup" aria-label={label} onKeyDown={radioKeys(values, value, onChange)}>
      {values.map((v) => (
        <button key={v} role="radio" aria-checked={v === value} tabIndex={v === value ? 0 : -1} className={v === value ? 'on' : ''} onClick={() => onChange(v)}>
          {labels[v]}
        </button>
      ))}
    </div>
  );
}

function FontSelect({ label, value, onChange }: { label: string; value: FontId; onChange: (f: FontId) => void }) {
  return (
    <span className="font-select">
      <select aria-label={label} value={value} onChange={(e) => onChange(e.target.value as FontId)}>
        {(Object.keys(FONTS) as FontId[]).map((f) => (
          <option key={f} value={f}>
            {FONTS[f].label}
          </option>
        ))}
      </select>
      <span className="font-preview" style={{ fontFamily: FONTS[value].stack }}>
        The quick brown fox — <i>jumps</i> <b>over</b>
      </span>
    </span>
  );
}

export function Appearance() {
  const p = usePreferences();
  const set = preferences.set;
  return (
    <section className="section appearance">
      <h3>Appearance</h3>
      <SyncToggle />
      <div className="prop">
        <label>Theme</label>
        <div className="prop-value">
          <Choice label="Theme" values={THEMES} labels={THEME_LABELS} value={p.theme} onChange={(theme) => set({ theme })} />
        </div>
      </div>
      <div className="prop">
        <label>Palette</label>
        <div className="prop-value palettes" role="radiogroup" aria-label="Palette" onKeyDown={radioKeys(PALETTES, p.palette, (palette) => set({ palette }))}>
          {PALETTES.map((v) => (
            <button
              key={v}
              role="radio"
              aria-checked={v === p.palette}
              tabIndex={v === p.palette ? 0 : -1}
              className={`palette-swatch ${v === p.palette ? 'on' : ''}`}
              data-swatch={v}
              onClick={() => set({ palette: v })}
            >
              <span className="swatch-colors" aria-hidden>
                <i />
                <i />
                <i />
              </span>
              {PALETTE_LABELS[v]}
            </button>
          ))}
        </div>
      </div>
      <div className="prop">
        <label>Interface font</label>
        <div className="prop-value">
          <FontSelect label="Interface font" value={p.uiFont} onChange={(uiFont) => set({ uiFont })} />
        </div>
      </div>
      <div className="prop">
        <label>Editor font</label>
        <div className="prop-value">
          <FontSelect label="Editor font" value={p.editorFont} onChange={(editorFont) => set({ editorFont })} />
        </div>
      </div>
      <div className="prop">
        <label htmlFor="font-size">Text size</label>
        <div className="prop-value">
          <input
            id="font-size"
            type="range"
            min={FONT_SIZE.min}
            max={FONT_SIZE.max}
            step={1}
            value={p.fontSize}
            onChange={(e) => set({ fontSize: Number(e.target.value) })}
          />
          <span className="muted small">{p.fontSize} px</span>
        </div>
      </div>
      <div className="prop">
        <label>Page width</label>
        <div className="prop-value">
          <Choice label="Page width" values={EDITOR_WIDTHS} labels={WIDTH_LABELS} value={p.editorWidth} onChange={(editorWidth) => set({ editorWidth })} />
        </div>
      </div>
      <div className="row">
        <button onClick={() => preferences.reset()}>Reset to defaults</button>
      </div>
    </section>
  );
}

function SyncToggle() {
  const { enabled } = usePreferencesSync();
  const { connected } = useSyncStatus();
  return (
    <div className="sync-toggle">
      <label>
        <input
          type="checkbox"
          checked={enabled}
          disabled={!connected && !enabled}
          onChange={(e) => (e.target.checked ? preferencesSync.enable() : preferencesSync.disable())}
        />{' '}
        Sync appearance across devices
      </label>
      <p className="muted small">
        {enabled
          ? 'Theme, palette and fonts are shared with your other devices where this is on; text size and page width stay per device.'
          : connected
            ? 'Off: these settings apply to this browser only.'
            : 'These settings apply to this browser only. Connect Dropbox to sync them across devices.'}
      </p>
    </div>
  );
}
