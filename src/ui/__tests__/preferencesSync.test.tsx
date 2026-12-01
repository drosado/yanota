// @vitest-environment jsdom
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_PREFERENCES } from '../../core/preferences';
import { parsePreferencesFile, serializePreferencesFile } from '../../core/preferencesFile';
import { preferences, preferencesChannel as ch, preferencesSync } from '../preferences';
import { renderAt, resetDb } from './helpers';

const remoteFile = (palette: string, updated: string, theme = 'dark') =>
  serializePreferencesFile({ theme: theme as 'dark', palette: palette as 'nord', uiFont: 'inter', editorFont: 'system-sans' }, updated);
/** An upload as the sync engine does it: outgoing() first, then uploaded(). */
const upload = (rev: string) => {
  ch.outgoing();
  ch.uploaded(rev);
};
const T = (minute: number) => `2026-12-02T10:${String(minute).padStart(2, '0')}:00.000Z`;

beforeEach(async () => {
  await resetDb();
  localStorage.clear();
  preferences.init(); // loads (empty) state: sync off, default preferences
  preferencesSync.onChange(() => {});
});
// A failed assertion must not leave fake timers on for the following tests.
afterEach(() => vi.useRealTimers());

describe('synced preferences, this device', () => {
  it('while off, a remote file is only remembered; nothing changes', () => {
    ch.received(remoteFile('nord', T(1)), 'r1');
    expect(preferences.get()).toEqual(DEFAULT_PREFERENCES);
    expect(ch.rev).toBe('r1');
    expect(ch.outgoing()).toBeNull();
  });

  it("turning on adopts the synced look and keeps this device's size and width", () => {
    preferences.set({ fontSize: 18, editorWidth: 'wide' });
    ch.received(remoteFile('nord', T(1)), 'r1');
    const request = vi.fn();
    preferencesSync.onChange(request);
    preferencesSync.enable();
    expect(preferences.get()).toEqual({ theme: 'dark', palette: 'nord', uiFont: 'inter', editorFont: 'system-sans', fontSize: 18, editorWidth: 'wide' });
    expect(ch.outgoing()).toBeNull(); // nothing to upload: it took the remote version
    expect(request).toHaveBeenCalled();
  });

  it("turning on with nothing synced yet uploads this device's look", () => {
    preferences.set({ palette: 'sepia' });
    preferencesSync.enable();
    const out = ch.outgoing()!;
    expect(out.baseRev).toBeNull();
    expect(parsePreferencesFile(out.content).prefs.palette).toBe('sepia');
  });

  it('only theme, palette and fonts count as changes to sync', () => {
    preferencesSync.enable();
    upload('r1');
    const request = vi.fn();
    preferencesSync.onChange(request);
    preferences.set({ fontSize: 19, editorWidth: 'narrow' });
    expect(ch.outgoing()).toBeNull();
    expect(request).not.toHaveBeenCalled();
    preferences.set({ editorFont: 'atkinson' });
    expect(request).toHaveBeenCalledTimes(1);
    expect(parsePreferencesFile(ch.outgoing()!.content).prefs.editorFont).toBe('atkinson');
    expect(ch.outgoing()!.baseRev).toBe('r1');
  });

  it('a newer remote change wins over an older unsent local one', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(T(1)));
    preferencesSync.enable();
    upload('r1');
    preferences.set({ palette: 'sepia' }); // local change at 10:01, not sent
    ch.received(remoteFile('nord', T(5)), 'r2'); // another device changed it at 10:05
    expect(preferences.get().palette).toBe('nord');
    expect(ch.outgoing()).toBeNull();
  });

  it('a newer unsent local change wins over an older remote one, and replaces it', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(T(9)));
    preferencesSync.enable();
    upload('r1');
    preferences.set({ palette: 'sepia' }); // 10:09
    ch.received(remoteFile('nord', T(5)), 'r2'); // older
    expect(preferences.get().palette).toBe('sepia');
    expect(ch.outgoing()).toMatchObject({ baseRev: 'r2' });
  });

  it('a change made while an upload is in flight stays pending', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(T(1)));
    preferencesSync.enable();
    ch.outgoing(); // upload starts
    vi.setSystemTime(new Date(T(2)));
    preferences.set({ palette: 'nord' }); // changed meanwhile
    ch.uploaded('r1');
    expect(preferencesSync.get().remote?.prefs.palette).toBe('default'); // what was sent, not the newer change
    expect(parsePreferencesFile(ch.outgoing()!.content).prefs.palette).toBe('nord');
  });

  it('compares change times as instants, whatever their time zone', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(T(9)));
    preferencesSync.enable();
    upload('r1');
    preferences.set({ palette: 'sepia' }); // 10:09Z
    ch.received(remoteFile('nord', '2026-12-02T11:05:00+01:00'), 'r2'); // 10:05Z, older
    expect(preferences.get().palette).toBe('sepia');
  });

  it('a deleted remote file is uploaded again; after another account connects too', () => {
    preferencesSync.enable();
    upload('r1');
    ch.removed();
    expect(ch.outgoing()).toMatchObject({ baseRev: null });
    upload('r2');
    ch.reset();
    expect(ch.rev).toBeNull();
    expect(ch.outgoing()).toMatchObject({ baseRev: null });
  });

  it('turning off stops both directions', () => {
    preferencesSync.enable();
    preferencesSync.disable();
    preferences.set({ palette: 'nord' });
    expect(ch.outgoing()).toBeNull();
    ch.received(remoteFile('sepia', T(30)), 'r9');
    expect(preferences.get().palette).toBe('nord');
  });

  it('the sync state survives a reload; corrupt stored state means off', () => {
    preferencesSync.enable();
    upload('r1');
    preferences.init();
    expect(preferencesSync.get()).toMatchObject({ enabled: true, rev: 'r1' });
    localStorage.setItem('yanota.preferences.sync', '{broken');
    preferences.init();
    expect(preferencesSync.get()).toMatchObject({ enabled: false, rev: null });
  });
});

describe('Appearance → sync toggle', () => {
  it('needs Dropbox: disabled with a hint when not connected', async () => {
    renderAt('/settings');
    const toggle = await screen.findByRole('checkbox', { name: 'Sync appearance across devices' });
    expect(toggle).toBeDisabled();
    expect(screen.getByText(/Connect Dropbox to sync them across devices/)).toBeInTheDocument();
  });

  it('can always be turned off, and says what syncs when on', async () => {
    preferencesSync.enable();
    const user = userEvent.setup();
    renderAt('/settings');
    const toggle = await screen.findByRole('checkbox', { name: 'Sync appearance across devices' });
    expect(toggle).toBeChecked();
    expect(toggle).toBeEnabled();
    expect(screen.getByText(/text size and page width stay per device/)).toBeInTheDocument();
    await user.click(toggle);
    expect(preferencesSync.get().enabled).toBe(false);
  });
});
