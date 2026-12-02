import { expect, test, type Page } from '@playwright/test';
import { createVia } from './helpers';

async function newTask(page: Page, title: string, tag?: string) {
  await page.getByRole('navigation').getByRole('link', { name: /Tasks/ }).click();
  await createVia(page, page.getByRole('button', { name: /New task/ }));
  await page.locator('.title-input').fill(title);
  if (tag) {
    const input = page.getByRole('textbox', { name: 'Add tag' });
    await input.fill(tag);
    await input.press('Enter');
    await expect(page.locator('.tags-editor .tag-pill')).toHaveCount(1);
  }
}

test('board: drag a card to another state; filter by tag across List and Board', async ({ page }) => {
  await page.goto('/');
  await newTask(page, 'Write report', 'work');
  await newTask(page, 'Buy milk');
  await page.getByRole('navigation').getByRole('link', { name: /Tasks/ }).click();

  await page.getByRole('tab', { name: /Board/ }).click();
  await expect(page).toHaveURL(/\/type\/task\?view=board$/);
  const todo = page.getByRole('region', { name: 'To do' });
  const doing = page.getByRole('region', { name: 'In progress' });
  await expect(todo.locator('.kanban-card')).toHaveCount(2);

  // A real mouse drag (HTML5 drag and drop) to "In progress".
  await todo.locator('.kanban-card', { hasText: 'Write report' }).dragTo(doing);
  await expect(doing.locator('.kanban-card', { hasText: 'Write report' })).toBeVisible();
  await expect(todo.locator('.kanban-card')).toHaveCount(1);

  // The list agrees.
  await page.getByRole('tab', { name: /List/ }).click();
  const inProgress = page.locator('section', { has: page.locator('h3 .status-badge', { hasText: 'In progress' }) });
  await expect(inProgress.getByText('Write report')).toBeVisible();

  // Filter by #work: only the tagged task, in both tabs, and after a reload.
  await page.getByRole('group', { name: 'Filter by tag' }).getByRole('button', { name: '#work' }).click();
  await expect(page.locator('.obj-list .chip')).toHaveCount(1);
  await page.getByRole('tab', { name: /Board/ }).click();
  await expect(page.locator('.kanban-card')).toHaveCount(1);
  await page.reload();
  await expect(page).toHaveURL(/view=board&tags=/);
  await expect(page.locator('.kanban-card')).toHaveText(/Write report/);
});

test('tag filter changes do not add history entries: Back leaves the Tasks page', async ({ page }) => {
  await page.goto('/');
  await newTask(page, 'Tagged', 'work');
  await page.getByRole('navigation').getByRole('link', { name: /Calendar/ }).click();
  await page.getByRole('navigation').getByRole('link', { name: /Tasks/ }).click();
  const work = page.getByRole('group', { name: 'Filter by tag' }).getByRole('button', { name: '#work' });
  await work.click();
  await work.click();
  await work.click();
  await expect(page).toHaveURL(/tags=/);
  await page.goBack();
  await expect(page).toHaveURL(/\/calendar$/);
});

test('calendar: drag a task to another day to change its due date; the change is saved', async ({ page }) => {
  const now = new Date();
  const iso = (d: number) => `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  await page.goto('/');
  await newTask(page, 'Renew passport');
  await page.locator('.prop', { hasText: 'Due' }).locator('input[type="date"]').fill(iso(9));
  await page.getByRole('navigation').getByRole('link', { name: /Calendar/ }).click();
  const task = page.locator(`[data-date="${iso(9)}"]`).getByRole('link', { name: /Renew passport/ });
  await expect(task).toBeVisible();
  // A real mouse drag (HTML5 drag and drop).
  await task.dragTo(page.locator(`[data-date="${iso(23)}"]`));
  await expect(page.locator(`[data-date="${iso(23)}"]`).getByRole('link', { name: /Renew passport/ })).toBeVisible();
  await expect(page.locator(`[data-date="${iso(9)}"]`)).not.toContainText('Renew passport');
  // Saved: the task page shows the new date after navigating there.
  await page.locator(`[data-date="${iso(23)}"]`).getByRole('link', { name: /Renew passport/ }).click();
  await expect(page.locator('.prop', { hasText: 'Due' }).locator('input[type="date"]')).toHaveValue(iso(23));
});
