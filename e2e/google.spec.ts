import { expect, test } from '@playwright/test';
import { FakeGoogle } from './fake-google';

test('connect a personal and a work Google account through the sign-in window, list calendars, disconnect', async ({ page, context }) => {
  const google = new FakeGoogle();
  await google.attach(context);
  await page.goto('/settings');

  google.choose = ['me@gmail.com', 'me@work.example'];
  const popup = page.waitForEvent('popup');
  await page.getByRole('button', { name: 'Connect a Google account' }).click();
  await (await popup).waitForEvent('close'); // the callback page closes itself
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
