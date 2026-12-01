import { expect, test } from '@playwright/test';
import { editor, idFromUrl, selectText, storedBody } from './helpers';

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await expect(editor(page)).toBeVisible();
});

test('select a sentence in the daily note → Task, linked both ways', async ({ page }) => {
  const dailyId = idFromUrl(page);
  expect(dailyId).toMatch(/^daily-\d{4}-\d{2}-\d{2}$/);
  await editor(page).click();
  await page.keyboard.type('Planning. Send the budget draft to Anna. Then lunch.');
  await selectText(page, 'Send the budget draft to Anna');
  await page.locator('.bubble').getByRole('button', { name: /Task/ }).click();

  const link = editor(page).locator('a[href^="yanota:"]');
  await expect(link).toHaveText('Send the budget draft to Anna');
  await expect(page.locator('.toast')).toContainText('Created task “Send the budget draft to Anna”');
  await expect.poll(() => storedBody(page, dailyId)).toMatch(/^Planning\. \[Send the budget draft to Anna\]\(yanota:\w+\)\. Then lunch\.$/);

  // The toast's "open" goes to the new task, which links back to the daily note.
  await page.locator('.toast').getByRole('link', { name: 'open' }).click();
  await expect(page.locator('.type-badge')).toHaveText(/Task/);
  await expect(page.locator('.title-input')).toHaveValue('Send the budget draft to Anna');
  await expect(page.locator('.prop', { hasText: 'Status' }).locator('select')).toHaveValue('todo');
  await expect(page.locator('.backlinks')).toContainText('Planning. Send the budget draft to Anna. Then lunch.');

  // And clicking the link in the note navigates too (after reload: persisted).
  await page.goto(`/o/${dailyId}`);
  await page.reload();
  await editor(page).locator('a[href^="yanota:"]').click();
  await expect(page.locator('.type-badge')).toHaveText(/Task/);
});

test('each quick type creates the right kind of object', async ({ page }) => {
  await editor(page).click();
  await page.keyboard.type('Anna Kickoff Apollo Ideas');
  for (const [word, type] of [
    ['Anna', 'Person'],
    ['Kickoff', 'Meeting'],
    ['Apollo', 'Project'],
    ['Ideas', 'Note'],
  ]) {
    await selectText(page, word);
    await page.locator('.bubble').getByRole('button', { name: new RegExp(type) }).click();
    await expect(page.locator('.toast')).toContainText(`Created ${type.toLowerCase()} “${word}”`);
  }
  await expect(editor(page).locator('a[href^="yanota:"]')).toHaveCount(4);
  await page.goto('/type/meeting');
  await expect(page.getByText('Kickoff')).toBeVisible();
});

test('Link… connects the selection to an existing object', async ({ page }) => {
  await page.keyboard.press('Control+k');
  await page.getByPlaceholder('Search or create…').fill('Project Apollo');
  await page.getByText('Create project “Project Apollo”').click();
  await expect(page.locator('.type-badge')).toHaveText(/Project/);
  const projectId = idFromUrl(page);

  await page.getByRole('link', { name: /Today/ }).click();
  await editor(page).click();
  await page.keyboard.type('Status of apollo is green');
  await selectText(page, 'apollo');
  await page.locator('.bubble').getByRole('button', { name: /Link…/ }).click();
  await expect(page.getByPlaceholder('Link selection to…')).toHaveValue('apollo');
  await page.locator('.picker li', { hasText: 'Project Apollo' }).first().click();
  await expect(editor(page).locator(`a[href="yanota:${projectId}"]`)).toHaveText('apollo');

  // Unlink from the bubble menu.
  await selectText(page, 'apollo');
  await expect(page).toHaveURL(/daily-/); // selecting link text must not follow the link
  await page.locator('.bubble').getByRole('button', { name: 'Unlink' }).click();
  await expect(editor(page).locator('a')).toHaveCount(0);
});

test('Markdown shortcuts and formatting are stored as Markdown', async ({ page }) => {
  const id = idFromUrl(page);
  await editor(page).click();
  await page.keyboard.type('# Heading');
  await page.keyboard.press('Enter');
  await page.keyboard.type('- first');
  await page.keyboard.press('Enter');
  await page.keyboard.type('second');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  await page.keyboard.type('make this bold and this italic');
  await selectText(page, 'bold');
  await page.locator('.bubble').getByRole('button', { name: 'B' }).click();
  await selectText(page, 'italic');
  await page.locator('.bubble').getByRole('button', { name: 'I', exact: true }).click();

  await expect(editor(page).locator('h1')).toHaveText('Heading');
  await expect(editor(page).locator('li')).toHaveCount(2);
  await expect
    .poll(() => storedBody(page, id))
    .toBe('# Heading\n\n- first\n- second\n\nmake this **bold** and this *italic*');

  await page.reload();
  await expect(editor(page).locator('strong')).toHaveText('bold');
  await expect(editor(page).locator('em')).toHaveText('italic');
});

test('the bubble menu only appears for a non-empty selection', async ({ page }) => {
  await editor(page).click();
  await page.keyboard.type('Some text');
  await expect(page.locator('.bubble')).toBeHidden();
  await selectText(page, 'text');
  await expect(page.locator('.bubble')).toBeVisible();
  await page.keyboard.press('End');
  await expect(page.locator('.bubble')).toBeHidden();
});

test('dragging selected link text does not follow the link (regression)', async ({ page }) => {
  await page.keyboard.press('Control+k');
  await page.getByPlaceholder('Search or create…').fill('Zed');
  await page.getByText('Create person “Zed”').click();
  await expect(page.locator('.type-badge')).toHaveText(/Person/);
  await page.getByRole('navigation').getByRole('link', { name: /Today/ }).click();
  await editor(page).click();
  await page.keyboard.type('Ask zed today');
  await selectText(page, 'zed');
  await page.locator('.bubble').getByRole('button', { name: /Link…/ }).click();
  await page.locator('.picker li', { hasText: 'Zed' }).first().click();
  await expect(editor(page).locator('a')).toHaveText('zed');
  // "zed" is still selected; dragging it is the browser's move-text gesture and ends with a click on the link.
  const box = (await editor(page).locator('a').boundingBox())!;
  await page.mouse.move(box.x + 4, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width + 40, box.y + box.height / 2, { steps: 5 });
  await page.mouse.up();
  await expect(page).toHaveURL(/daily-/);
  // A plain click still follows it (even while its text is selected).
  await editor(page).locator('a').click();
  await expect(page.locator('.type-badge')).toHaveText(/Person/);
});

test('formatting from the bubble never takes the focus away from the editor', async ({ page }) => {
  await editor(page).click();
  await page.keyboard.type('keep focus here');
  await selectText(page, 'focus');
  // The click handlers give the focus back right away, so count losses instead of checking the end state.
  await editor(page).evaluate((el) => {
    (window as unknown as { blurs: number }).blurs = 0;
    el.addEventListener('focusout', () => (window as unknown as { blurs: number }).blurs++);
  });
  await page.locator('.bubble').getByRole('button', { name: 'B' }).click();
  await page.locator('.bubble').getByRole('button', { name: 'I', exact: true }).click();
  expect(await page.evaluate(() => (window as unknown as { blurs: number }).blurs)).toBe(0);
  await expect(editor(page).locator('strong em, em strong')).toHaveText('focus');
});
