import 'fake-indexeddb/auto';
import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/react';
import { afterEach } from 'vitest';

afterEach(() => {
  if (typeof document !== 'undefined') cleanup();
});

// jsdom has no layout engine; ProseMirror and floating-ui call these when scrolling the
// selection into view or positioning the bubble menu.
if (typeof document !== 'undefined') {
  const rect = () => ({ x: 0, y: 0, top: 0, left: 0, bottom: 0, right: 0, width: 0, height: 0, toJSON: () => ({}) }) as DOMRect;
  const rects = () => Object.assign([], { item: () => null }) as unknown as DOMRectList;
  Range.prototype.getBoundingClientRect ??= rect;
  Range.prototype.getClientRects ??= rects;
  // Text nodes (ProseMirror measures them through ranges, but some paths call this directly).
  (Text.prototype as unknown as { getClientRects: () => DOMRectList }).getClientRects ??= rects;
  document.elementFromPoint ??= () => null;
  (Selection.prototype as unknown as { modify: () => void }).modify ??= () => {};
}
