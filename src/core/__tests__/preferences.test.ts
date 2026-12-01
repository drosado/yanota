import { describe, expect, it } from 'vitest';
import { DEFAULT_PREFERENCES, effectiveMode, FONT_SIZE, normalizePreferences } from '../preferences';

describe('normalizePreferences', () => {
  it('fills defaults for missing or non-object input', () => {
    expect(normalizePreferences(undefined)).toEqual(DEFAULT_PREFERENCES);
    expect(normalizePreferences(null)).toEqual(DEFAULT_PREFERENCES);
    expect(normalizePreferences('dark')).toEqual(DEFAULT_PREFERENCES);
    expect(normalizePreferences({})).toEqual(DEFAULT_PREFERENCES);
  });

  it('keeps valid values', () => {
    const p = { theme: 'dark', palette: 'nord', uiFont: 'inter', editorFont: 'source-serif', fontSize: 18, editorWidth: 'wide' };
    expect(normalizePreferences(p)).toEqual(p);
  });

  it('replaces invalid values field by field, and drops unknown keys', () => {
    expect(normalizePreferences({ theme: 'purple', palette: 'sepia', uiFont: 'Comic Sans', editorWidth: 3, extra: 'x' })).toEqual({
      ...DEFAULT_PREFERENCES,
      palette: 'sepia',
    });
  });

  it('clamps and rounds the font size; non-numbers fall back', () => {
    expect(normalizePreferences({ fontSize: 99 }).fontSize).toBe(FONT_SIZE.max);
    expect(normalizePreferences({ fontSize: 2 }).fontSize).toBe(FONT_SIZE.min);
    expect(normalizePreferences({ fontSize: 16.6 }).fontSize).toBe(17);
    expect(normalizePreferences({ fontSize: '18' }).fontSize).toBe(DEFAULT_PREFERENCES.fontSize);
    expect(normalizePreferences({ fontSize: NaN }).fontSize).toBe(DEFAULT_PREFERENCES.fontSize);
  });

  it('does not inherit values from the prototype', () => {
    expect(normalizePreferences(JSON.parse('{"__proto__": {"theme": "dark"}}')).theme).toBe('system');
  });
});

it('effectiveMode follows the system only for the "system" theme', () => {
  expect(effectiveMode('system', true)).toBe('dark');
  expect(effectiveMode('system', false)).toBe('light');
  expect(effectiveMode('light', true)).toBe('light');
  expect(effectiveMode('dark', false)).toBe('dark');
});
