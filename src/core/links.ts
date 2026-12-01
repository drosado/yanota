/** Link extraction: what an object points to. */
import { getType, type YObject } from './types';

export const LINK_SCHEME = 'yanota';

/** Matches the target of a Markdown link `[label](yanota:ID)`. */
const BODY_LINK = /\]\(\s*<?yanota:([A-Za-z0-9_-]+)>?(?:\s+"[^"]*")?\s*\)/g;

export const objectHref = (id: string) => `${LINK_SCHEME}:${id}`;

export function idFromHref(href: string | null | undefined): string | null {
  if (!href) return null;
  const m = /^yanota:([A-Za-z0-9_-]+)$/.exec(href.trim());
  return m ? m[1] : null;
}

export function bodyLinks(body: string): string[] {
  const out: string[] = [];
  for (const m of body.matchAll(BODY_LINK)) out.push(m[1]);
  return out;
}

export function fieldLinks(obj: Pick<YObject, 'type' | 'props'>): string[] {
  const out: string[] = [];
  for (const f of getType(obj.type).fields) {
    const v = obj.props[f.key];
    if (f.kind === 'ref' && typeof v === 'string' && v) out.push(v);
    if ((f.kind === 'refs' || f.kind === 'tags') && Array.isArray(v)) out.push(...v.filter(Boolean));
  }
  return out;
}

/** All distinct outgoing links (fields + body), excluding self-links. */
export function extractLinks(obj: Pick<YObject, 'id' | 'type' | 'props' | 'body'>): string[] {
  const set = new Set([...fieldLinks(obj), ...bodyLinks(obj.body)]);
  set.delete(obj.id);
  return [...set];
}
