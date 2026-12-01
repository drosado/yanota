import { expect, type Locator, type Page } from '@playwright/test';

export const editor = (page: Page) => page.locator('.tiptap');

/** Collapse the selection in the editor's own state and in the page, until both stay collapsed. */
export async function collapseSelection(page: Page, within: Locator = editor(page)) {
  // ProseMirror writes its state selection back into the page when it re-renders or regains focus,
  // which undoes a collapse of the page's selection alone.
  await expect
    .poll(() =>
      within.evaluate((root) => {
        type Ed = { state: { selection: { empty: boolean; to: number } }; commands: { setTextSelection: (pos: number) => boolean } };
        const host = root.closest('.tiptap') ?? root.querySelector('.tiptap');
        const ed = (host as (Element & { editor?: Ed }) | null)?.editor;
        const sel = getSelection();
        const collapsed = (sel?.isCollapsed ?? true) && (!ed || ed.state.selection.empty);
        if (ed && !ed.state.selection.empty) ed.commands.setTextSelection(ed.state.selection.to);
        if (sel && !sel.isCollapsed) sel.collapseToEnd();
        return collapsed;
      }),
    )
    .toBe(true);
}

/**
 * Select `text` inside the editor with a real mouse drag (like a user would). Any existing
 * selection is collapsed first: a drag that starts inside a selection moves that text instead.
 */
export async function selectText(page: Page, text: string, within: Locator = editor(page)) {
  await collapseSelection(page, within);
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

/** The stored title and body of an object, read straight from IndexedDB. */
export async function stored(page: Page, id: string): Promise<{ title: string; body: string } | null> {
  return page.evaluate(
    (id) =>
      new Promise<{ title: string; body: string } | null>((resolve, reject) => {
        const req = indexedDB.open('yanota');
        req.onsuccess = () => {
          const get = req.result.transaction('objects').objectStore('objects').get(id);
          get.onsuccess = () => resolve(get.result ? { title: get.result.title, body: get.result.body } : null);
          get.onerror = () => reject(get.error);
        };
      }),
    id,
  );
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

/**
 * Click a "New …" button and wait for the new object's page (URL changed, empty title), so that
 * typing does not land in the page being left, which has a title input of its own.
 */
export async function createVia(page: Page, button: Locator) {
  const from = page.url();
  await button.click();
  await expect(page).not.toHaveURL(from);
  await expect(page.locator('.title-input')).toHaveValue('');
}
