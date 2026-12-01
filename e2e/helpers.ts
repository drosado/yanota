import { expect, type Locator, type Page } from '@playwright/test';

export const editor = (page: Page) => page.locator('.tiptap');

/** Select `text` inside the editor with a real mouse drag (like a user would). */
export async function selectText(page: Page, text: string, within: Locator = editor(page)) {
  const box = await within.evaluate((root, needle) => {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const i = n.textContent!.indexOf(needle);
      if (i < 0) continue;
      const r = document.createRange();
      r.setStart(n, i);
      r.setEnd(n, i + needle.length);
      const rects = r.getClientRects();
      const first = rects[0];
      const last = rects[rects.length - 1];
      return { x1: first.left + 1, y1: first.top + first.height / 2, x2: last.right - 1, y2: last.top + last.height / 2 };
    }
    throw new Error(`text not found: ${needle}`);
  }, text);
  await page.mouse.move(box.x1, box.y1);
  await page.mouse.down();
  await page.mouse.move(box.x2, box.y2, { steps: 5 });
  await page.mouse.up();
  await expect(page.locator('.bubble')).toBeVisible();
}

/** Wait until the debounced editor save has reached IndexedDB. */
export async function storedBody(page: Page, id: string): Promise<string> {
  return page.evaluate(
    (id) =>
      new Promise<string>((resolve, reject) => {
        const req = indexedDB.open('yanota');
        req.onsuccess = () => {
          const get = req.result.transaction('objects').objectStore('objects').get(id);
          get.onsuccess = () => resolve(get.result?.body ?? '');
          get.onerror = () => reject(get.error);
        };
      }),
    id,
  );
}

export const idFromUrl = (page: Page) => new URL(page.url()).pathname.replace(/^\/o\//, '');
