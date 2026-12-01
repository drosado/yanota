import { expect, it } from 'vitest';
import { SOURCE_URL, sourceUrl } from '../config';

it('sourceUrl links the exact commit when the build knows it, else the repository', () => {
  expect(sourceUrl('3d3c42e5aac5ba805825da76410c181273ba90b1')).toBe(`${SOURCE_URL}/tree/3d3c42e5aac5ba805825da76410c181273ba90b1`);
  expect(sourceUrl('')).toBe(SOURCE_URL);
  expect(sourceUrl('not a sha; rm -rf')).toBe(SOURCE_URL);
});
