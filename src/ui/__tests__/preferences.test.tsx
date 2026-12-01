// @vitest-environment jsdom
import { fireEvent, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_PREFERENCES, FONTS } from '../../core/preferences';
import { applyPreferences, loadPreferences, preferences } from '../preferences';
import { renderAt, resetDb } from './helpers';

const root = document.documentElement;
const cssVar = (name: string) => root.style.getPropertyValue(name);

/** A controllable matchMedia('(prefers-color-scheme: dark)'). */
function fakeSystemDarkMode(initial: boolean) {
  const listeners = new Set<() => void>();
  const mq = { matches: initial, addEventListener: (_: string, l: () => void) => listeners.add(l), removeEventListener: () => {} };
  vi.stubGlobal('matchMedia', () => mq);
  return (dark: boolean) => {
    mq.matches = dark;
    listeners.forEach((l) => l());
  };
}

beforeEach(async () => {
  await resetDb();
  localStorage.clear();
  root.removeAttribute('data-mode');
  root.removeAttribute('data-palette');
  root.removeAttribute('style');
  preferences.reset();
});
afterEach(() => vi.unstubAllGlobals());

describe('preferences store', () => {
  it('loadPreferences: defaults for nothing stored or corrupt JSON; validates stored values', () => {
    expect(loadPreferences()).toEqual(DEFAULT_PREFERENCES);
    localStorage.setItem('yanota.preferences', '{not json');
    expect(loadPreferences()).toEqual(DEFAULT_PREFERENCES);
    localStorage.setItem('yanota.preferences', JSON.stringify({ theme: 'dark', fontSize: 1000 }));
    expect(loadPreferences()).toMatchObject({ theme: 'dark', fontSize: 20 });
  });

  it('applyPreferences sets the mode, palette and CSS variables on <html>', () => {
    applyPreferences({ ...DEFAULT_PREFERENCES, theme: 'dark', palette: 'sepia', editorFont: 'atkinson', fontSize: 17, editorWidth: 'narrow' }, root, false);
    expect(root.dataset).toMatchObject({ mode: 'dark', palette: 'sepia' });
    expect(cssVar('--font-editor')).toBe(FONTS.atkinson.stack);
    expect(cssVar('--font-ui')).toBe(FONTS['system-sans'].stack);
    expect(cssVar('--font-size')).toBe('17px');
    expect(cssVar('--editor-width')).toBe('680px');
  });

  it('set persists, applies and notifies; reset clears storage', () => {
    const listener = vi.fn();
    const off = preferences.subscribe(listener);
    preferences.set({ palette: 'nord' });
    expect(JSON.parse(localStorage.getItem('yanota.preferences')!)).toMatchObject({ palette: 'nord' });
    expect(root.dataset.palette).toBe('nord');
    expect(listener).toHaveBeenCalledTimes(1);
    preferences.reset();
    expect(localStorage.getItem('yanota.preferences')).toBeNull();
    expect(root.dataset.palette).toBe('default');
    off();
  });

  it("'System' follows the operating system's dark mode, live; an explicit theme ignores it", () => {
    const setSystemDark = fakeSystemDarkMode(false);
    preferences.init();
    expect(root.dataset.mode).toBe('light');
    setSystemDark(true);
    expect(root.dataset.mode).toBe('dark');
    preferences.set({ theme: 'light' });
    setSystemDark(true);
    expect(root.dataset.mode).toBe('light');
  });
});

describe('Settings → Appearance', () => {
  it('each control changes the page immediately and is remembered', async () => {
    const user = userEvent.setup();
    renderAt('/settings');
    await user.click(await screen.findByRole('radio', { name: 'Dark' }));
    expect(root.dataset.mode).toBe('dark');
    expect(screen.getByRole('radio', { name: 'Dark' })).toHaveAttribute('aria-checked', 'true');

    await user.click(screen.getByRole('radio', { name: 'Sepia' }));
    expect(root.dataset.palette).toBe('sepia');

    await user.selectOptions(screen.getByRole('combobox', { name: 'Editor font' }), 'Source Serif 4');
    expect(cssVar('--font-editor')).toBe(FONTS['source-serif'].stack);
    await user.selectOptions(screen.getByRole('combobox', { name: 'Interface font' }), 'Inter');
    expect(cssVar('--font-ui')).toBe(FONTS.inter.stack);

    // jsdom does not move a range input on arrow keys; set its value as the browser would.
    fireEvent.change(screen.getByRole('slider', { name: 'Text size' }), { target: { value: '17' } });
    expect(cssVar('--font-size')).toBe('17px');
    expect(screen.getByText('17 px')).toBeInTheDocument();

    await user.click(screen.getByRole('radio', { name: 'Wide' }));
    expect(cssVar('--editor-width')).toBe('1080px');

    expect(loadPreferences()).toEqual({ theme: 'dark', palette: 'sepia', uiFont: 'inter', editorFont: 'source-serif', fontSize: 17, editorWidth: 'wide' });
  });

  it('the font previews use the chosen font; Reset to defaults restores everything', async () => {
    const user = userEvent.setup();
    renderAt('/settings');
    await user.selectOptions(await screen.findByRole('combobox', { name: 'Editor font' }), 'Atkinson Hyperlegible');
    const preview = screen.getByRole('combobox', { name: 'Editor font' }).parentElement!.querySelector('.font-preview') as HTMLElement;
    expect(preview.style.fontFamily).toContain('Atkinson Hyperlegible');
    await user.click(screen.getByRole('button', { name: 'Reset to defaults' }));
    expect(loadPreferences()).toEqual(DEFAULT_PREFERENCES);
    expect(screen.getByRole('radio', { name: 'System' })).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByRole('combobox', { name: 'Editor font' })).toHaveValue('system-sans');
  });
});
