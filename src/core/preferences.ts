/** Appearance preferences: model, defaults and validation (values may come from storage or a synced file). */

export const THEMES = ['system', 'light', 'dark'] as const;
export const PALETTES = ['default', 'sepia', 'nord'] as const;
export const EDITOR_WIDTHS = ['narrow', 'normal', 'wide'] as const;

/** Fonts on offer: system fonts by name (nothing shipped) and bundled OFL fonts. */
export const FONTS = {
  'system-sans': { label: 'System sans-serif', stack: "system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif" },
  'system-serif': { label: 'System serif', stack: "Georgia, Cambria, 'Times New Roman', serif" },
  'system-mono': { label: 'System monospace', stack: "ui-monospace, Consolas, 'SF Mono', Menlo, monospace" },
  inter: { label: 'Inter', stack: "'Inter', system-ui, sans-serif" },
  'source-serif': { label: 'Source Serif 4', stack: "'Source Serif 4', Georgia, serif" },
  atkinson: { label: 'Atkinson Hyperlegible', stack: "'Atkinson Hyperlegible', system-ui, sans-serif" },
} as const;

export type Theme = (typeof THEMES)[number];
export type Palette = (typeof PALETTES)[number];
export type EditorWidth = (typeof EDITOR_WIDTHS)[number];
export type FontId = keyof typeof FONTS;

export interface Preferences {
  theme: Theme;
  palette: Palette;
  uiFont: FontId;
  editorFont: FontId;
  /** Base font size in px. */
  fontSize: number;
  editorWidth: EditorWidth;
}

export const FONT_SIZE = { min: 13, max: 20 } as const;

export const DEFAULT_PREFERENCES: Preferences = {
  theme: 'system',
  palette: 'default',
  uiFont: 'system-sans',
  editorFont: 'system-sans',
  fontSize: 15,
  editorWidth: 'normal',
};

const oneOf = <T extends string>(values: readonly T[], v: unknown, fallback: T): T =>
  typeof v === 'string' && (values as readonly string[]).includes(v) ? (v as T) : fallback;

/** A valid Preferences from anything: unknown or invalid fields fall back to their defaults. */
export function normalizePreferences(input: unknown): Preferences {
  const o = input && typeof input === 'object' ? (input as Record<string, unknown>) : {};
  const d = DEFAULT_PREFERENCES;
  const fonts = Object.keys(FONTS) as FontId[];
  const size = typeof o.fontSize === 'number' && Number.isFinite(o.fontSize) ? Math.round(o.fontSize) : d.fontSize;
  return {
    theme: oneOf(THEMES, o.theme, d.theme),
    palette: oneOf(PALETTES, o.palette, d.palette),
    uiFont: oneOf(fonts, o.uiFont, d.uiFont),
    editorFont: oneOf(fonts, o.editorFont, d.editorFont),
    fontSize: Math.min(FONT_SIZE.max, Math.max(FONT_SIZE.min, size)),
    editorWidth: oneOf(EDITOR_WIDTHS, o.editorWidth, d.editorWidth),
  };
}

/** The light/dark mode actually shown: the theme, or the system's when the theme is "system". */
export function effectiveMode(theme: Theme, systemPrefersDark: boolean): 'light' | 'dark' {
  return theme === 'system' ? (systemPrefersDark ? 'dark' : 'light') : theme;
}

/** CSS max-width of the page content for each editor width. */
export const EDITOR_WIDTH_PX: Record<EditorWidth, number> = { narrow: 680, normal: 820, wide: 1080 };

/** Preferences shared between devices when sync is on; text size and page width stay per device. */
export const SYNCED_KEYS = ['theme', 'palette', 'uiFont', 'editorFont'] as const;
export type SyncedPreferences = Pick<Preferences, (typeof SYNCED_KEYS)[number]>;

export function syncedPart(p: Preferences): SyncedPreferences {
  return { theme: p.theme, palette: p.palette, uiFont: p.uiFont, editorFont: p.editorFont };
}
