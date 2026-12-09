import { expect, test } from '@playwright/test';
import { FakeDropbox } from './fake-dropbox';
import { FakeGoogle } from './fake-google';
import { createVia } from './helpers';

test('connect a personal and a work Google account through the sign-in window, list calendars, disconnect', async ({ page, context }) => {
  const google = new FakeGoogle();
  await google.attach(context);
  await new FakeDropbox().attach(context);
  await page.goto('/settings');

  google.choose = ['me@gmail.com', 'me@work.example'];
  const popupEvent = page.waitForEvent('popup');
  await page.getByRole('button', { name: 'Connect a Google account' }).click();
  const popup = await popupEvent;
  const popupSync: string[] = [];
  popup.on('request', (r) => r.url().includes('dropboxapi.com') && popupSync.push(r.url()));
  await popup.waitForEvent('close'); // the callback page closes itself
  expect(popupSync).toEqual([]); // the sign-in window does not sync: it closes at once
  const personal = page.getByRole('listitem', { name: 'me@gmail.com' });
  await expect(personal.getByText('Connected')).toBeVisible();
  expect(google.signIns[0]).toMatchObject({ response_type: 'token', prompt: 'select_account', redirect_uri: 'http://localhost:5173/auth/google' });

  await page.getByRole('button', { name: 'Connect another Google account' }).click();
  const work = page.getByRole('listitem', { name: 'me@work.example' });
  await expect(work.getByText('Connected')).toBeVisible();

  await work.getByRole('button', { name: 'Show calendars' }).click();
  await expect(work.getByRole('list', { name: 'Calendars of me@work.example' })).toHaveText(/me@work\.example \(primary\)\s*Team/);

  // Reloading keeps the accounts.
  await page.reload();
  await expect(page.getByRole('listitem', { name: /@/ })).toHaveCount(2);

  await personal.getByRole('button', { name: 'Disconnect' }).click();
  await expect(personal).toHaveCount(0);
  expect(google.revoked).toEqual(['tok-me@gmail.com']);
});

test('meetings go to the Google calendar their tag selects, follow edits and tag changes, and leave when deleted', async ({ page, context }) => {
  const google = new FakeGoogle();
  await google.attach(context);
  const dropbox = new FakeDropbox();
  await dropbox.attach(context);
  await page.goto('/settings');
  google.choose = ['me@gmail.com', 'me@work.example'];
  await page.getByRole('button', { name: 'Connect a Google account' }).click();
  await expect(page.getByRole('listitem', { name: 'me@gmail.com' }).getByText('Connected')).toBeVisible();
  await page.getByRole('button', { name: 'Connect another Google account' }).click();
  await expect(page.getByRole('listitem', { name: 'me@work.example' }).getByText('Connected')).toBeVisible();

  // A meeting tagged #work.
  await page.getByRole('navigation').getByRole('link', { name: /Meetings/ }).click();
  await createVia(page, page.getByRole('button', { name: /New meeting/ }));
  await page.locator('.title-input').fill('Planning');
  await page.locator('.prop', { hasText: 'Start' }).locator('input[type="datetime-local"]').fill('2026-12-15T09:30');
  const tagInput = page.getByRole('textbox', { name: 'Add tag' });
  await tagInput.fill('work');
  await tagInput.press('Enter');
  await expect(page.locator('.tags-editor .tag-pill')).toHaveCount(1);
  const meetingUrl = page.url();

  // Rules: #work → the work account's Team calendar; everything else → Family.
  await page.getByRole('navigation').getByRole('link', { name: /Settings/ }).click();
  const fallback = page.getByRole('combobox', { name: 'Default calendar' });
  await expect(fallback.getByRole('option', { name: 'Family — me@gmail.com' })).toBeAttached();
  await fallback.selectOption({ label: 'Family — me@gmail.com' });
  await page.getByRole('combobox', { name: 'Tag for a new rule' }).selectOption({ label: '#work' });
  await page.getByRole('combobox', { name: 'Calendar for a new rule' }).selectOption({ label: 'Team — me@work.example' });
  await page.getByRole('button', { name: 'Add rule' }).click();
  await expect.poll(() => google.eventList(), { timeout: 15_000 }).toEqual(['me@work.example/team-me@work.example: Planning']);
  await page.goto(meetingUrl);
  await expect(page.getByRole('status', { name: 'Google Calendar' })).toHaveText('📅 In Google Calendar: Team (me@work.example)');
  // The rules reach Dropbox, for the other devices.
  await expect.poll(() => dropbox.files.get('/.yanota/calendar.md')?.content ?? '', { timeout: 15_000 }).toContain('calendar: team-me@work.example');

  // Removing the tag moves the event to the default calendar; a rename follows.
  await page.locator('.tags-editor').getByTitle('Remove tag work').click();
  await page.locator('.title-input').fill('Planning v2');
  await page.getByRole('navigation').getByRole('link', { name: /Meetings/ }).click();
  await expect.poll(() => google.eventList(), { timeout: 15_000 }).toEqual(['me@gmail.com/team-me@gmail.com: Planning v2']);

  // Deleting the meeting deletes the event.
  await page.getByRole('link', { name: /Planning v2/ }).click();
  page.once('dialog', (d) => void d.accept());
  await page.getByRole('button', { name: 'Delete' }).click();
  await expect.poll(() => google.eventList(), { timeout: 15_000 }).toEqual([]);
});
