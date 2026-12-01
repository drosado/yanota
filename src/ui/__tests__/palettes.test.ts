/** Every palette, in light and dark mode, keeps text readable (WCAG AA: contrast of at least 4.5:1). */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { PALETTES } from '../../core/preferences';

const css = readFileSync(new URL('../styles.css', import.meta.url), 'utf8');

/** Custom properties declared in the rule whose selector is exactly `selector`. */
function block(selector: string): Record<string, string> {
  const start = css.indexOf(`${selector} {`);
  if (start < 0) return {};
  const body = css.slice(start + selector.length + 2, css.indexOf('}', start));
  return Object.fromEntries([...body.matchAll(/(--[a-z-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]));
}

/** The colours in effect for a palette and mode, following the cascade order in styles.css. */
function colours(palette: string, mode: 'light' | 'dark') {
  return {
    ...block(':root'),
    ...(mode === 'dark' ? block(":root[data-mode='dark']") : {}),
    ...(palette !== 'default' ? block(`:root[data-palette='${palette}']`) : {}),
    ...(palette !== 'default' && mode === 'dark' ? block(`:root[data-palette='${palette}'][data-mode='dark']`) : {}),
  };
}

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
const contrast = (a: string, b: string) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

const PAIRS: [string, string][] = [
  ['--fg', '--bg'],
  ['--fg', '--bg-side'],
  ['--fg', '--bg-elev'],
  ['--muted', '--bg'],
  ['--muted', '--bg-side'],
  ['--accent', '--bg'],
  ['--danger', '--bg'],
  ['--danger', '--bg-side'],
  ['--on-accent', '--accent'],
];

describe.each(PALETTES.flatMap((p) => (['light', 'dark'] as const).map((m) => [p, m] as const)))('palette %s, %s mode', (palette, mode) => {
  const c = colours(palette, mode);
  it.each(PAIRS)('%s on %s has a contrast of at least 4.5:1', (fg, bg) => {
    expect(c[fg], `${fg} missing`).toMatch(/^#[0-9a-f]{6}$/i);
    expect(c[bg], `${bg} missing`).toMatch(/^#[0-9a-f]{6}$/i);
    expect(contrast(c[fg], c[bg])).toBeGreaterThanOrEqual(4.5);
  });
});

it('the contrast function matches known values', () => {
  expect(contrast('#000000', '#ffffff')).toBeCloseTo(21, 5);
  expect(contrast('#777777', '#ffffff')).toBeCloseTo(4.48, 2);
});

it.each(PALETTES)('the %s swatch in Settings shows that palette\'s light background, text and accent', (palette) => {
  const swatch = (n: number) => new RegExp(`\\[data-swatch='${palette}'\\] \\.swatch-colors i:nth-child\\(${n}\\) \\{ background: (#[0-9a-f]{6}); \\}`, 'i').exec(css)?.[1];
  const c = colours(palette, 'light');
  expect([swatch(1), swatch(2), swatch(3)]).toEqual([c['--bg'], c['--fg'], c['--accent']]);
});
