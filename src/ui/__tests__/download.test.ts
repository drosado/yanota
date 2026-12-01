// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { downloadFile } from '../download';

afterEach(() => vi.restoreAllMocks());

it('downloadFile clicks a temporary download link and revokes the object URL', async () => {
  URL.createObjectURL ??= () => '';
  URL.revokeObjectURL ??= () => {};
  const create = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:x');
  const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
  const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    expect(this.download).toBe('a.zip');
    expect(this.getAttribute('href')).toBe('blob:x');
    expect(document.body.contains(this)).toBe(true);
  });
  downloadFile('a.zip', new Uint8Array([1, 2]), 'application/zip');
  expect(create.mock.calls[0][0]).toBeInstanceOf(Blob);
  expect((create.mock.calls[0][0] as Blob).type).toBe('application/zip');
  expect(click).toHaveBeenCalledTimes(1);
  expect(document.querySelector('a[download]')).toBeNull();
  await new Promise((r) => setTimeout(r, 0));
  expect(revoke).toHaveBeenCalledWith('blob:x');
});
