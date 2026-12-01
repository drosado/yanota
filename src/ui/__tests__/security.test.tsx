// @vitest-environment jsdom
import { waitFor } from '@testing-library/react';
import { beforeEach, expect, it } from 'vitest';
import { repo } from '../../app';
import { renderAt, resetDb } from './helpers';

beforeEach(resetDb);

/** Notes come from Dropbox files that other tools (or an attacker with access) may have written. */
it('hostile Markdown cannot inject script, elements, event handlers or dangerous links', async () => {
  const body = [
    '[js link](javascript:alert(1))',
    '[JS upper](JaVaScRiPt:alert(1))',
    '[data link](data:text/html,<script>alert(1)</script>)',
    '[vb](vbscript:msgbox(1))',
    '<a href="javascript:alert(2)">raw a</a>',
    '<img src=x onerror="alert(3)">',
    '<script>alert(4)</script>',
    '<iframe src="https://evil.example"></iframe>',
    '<div onclick="alert(5)">div</div>',
    '![tracking pixel](https://evil.example/x.png)',
    '[ok](https://example.com) and [obj](yanota:ABC)',
  ].join('\n\n');
  const n = await repo.create('note', 'n', { body });
  renderAt(`/o/${n.id}`);
  const root = await waitFor(() => {
    const el = document.querySelector('.tiptap');
    if (!el?.textContent?.includes('ok and obj')) throw new Error('not rendered yet');
    return el;
  });
  const hrefs = [...root.querySelectorAll('[href]')].map((a) => a.getAttribute('href'));
  expect(hrefs.filter((h) => h)).toEqual(['https://example.com', 'yanota:ABC']);
  expect(hrefs.every((h) => !/^\s*(javascript|data|vbscript):/i.test(h ?? ''))).toBe(true);
  expect(root.querySelectorAll('script, img, iframe, object, embed, svg')).toHaveLength(0);
  const handlers = [...root.querySelectorAll('*')].flatMap((e) => [...e.attributes].filter((a) => /^on/i.test(a.name)));
  expect(handlers).toHaveLength(0);
});
