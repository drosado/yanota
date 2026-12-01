/** Pure graph-building logic for GraphView (kept separate so it can be unit tested). */
import type { StoredObject } from '../core/db';

export interface GNode {
  id: string;
  title: string;
  type: string;
  degree: number;
  x?: number;
  y?: number;
}

export interface GLink {
  source: string;
  target: string;
}

export interface GraphOptions {
  /** Show only the neighbourhood of this object. */
  focus?: string | null;
  /** Neighbourhood radius (links followed in both directions). */
  depth?: number;
  /** Types to leave out (the focused object is always shown). */
  hidden?: Set<string>;
  /** Without a focus: also show objects that have no links. */
  showOrphans?: boolean;
}

export function buildGraph(
  all: Pick<StoredObject, 'id' | 'title' | 'type' | 'links'>[],
  { focus = null, depth = 2, hidden = new Set(), showOrphans = false }: GraphOptions = {},
): { nodes: GNode[]; links: GLink[] } {
  const objs = all.filter((o) => !hidden.has(o.type) || o.id === focus);
  const ids = new Set(objs.map((o) => o.id));
  // Links to missing/hidden objects are dropped.
  let links = objs.flatMap((o) => o.links.filter((t) => ids.has(t)).map((t) => ({ source: o.id, target: t })));

  let keep: Set<string>;
  if (focus && ids.has(focus)) {
    const adj = new Map<string, string[]>();
    for (const l of links) {
      adj.set(l.source, [...(adj.get(l.source) ?? []), l.target]);
      adj.set(l.target, [...(adj.get(l.target) ?? []), l.source]);
    }
    keep = new Set([focus]);
    let frontier = [focus];
    for (let i = 0; i < depth; i++) {
      const next: string[] = [];
      for (const id of frontier)
        for (const n of adj.get(id) ?? [])
          if (!keep.has(n)) {
            keep.add(n);
            next.push(n);
          }
      frontier = next;
    }
  } else {
    keep = showOrphans ? ids : new Set(links.flatMap((l) => [l.source, l.target]));
  }

  links = links.filter((l) => keep.has(l.source) && keep.has(l.target));
  const degree = new Map<string, number>();
  for (const l of links) for (const id of [l.source, l.target]) degree.set(id, (degree.get(id) ?? 0) + 1);
  const nodes = objs
    .filter((o) => keep.has(o.id))
    .map((o) => ({ id: o.id, title: o.title || 'Untitled', type: o.type, degree: degree.get(o.id) ?? 0 }));
  return { nodes, links };
}
