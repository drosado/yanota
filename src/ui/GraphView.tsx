import ForceGraph2D from 'react-force-graph-2d';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { BUILTIN_TYPES, getType } from '../core/types';
import { useObjects } from './common';
import { buildGraph, type GNode } from './graphData';
import { usePreferences } from './preferences';


export function GraphView() {
  const [params] = useSearchParams();
  const focus = params.get('focus');
  const [depth, setDepth] = useState(2);
  const [hidden, setHidden] = useState<Set<string>>(() => new Set());
  const [showOrphans, setShowOrphans] = useState(false);
  const all = useObjects();
  const navigate = useNavigate();
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 800, h: 600 });

  useEffect(() => {
    if (!box.current) return;
    const ro = new ResizeObserver(([e]) => setSize({ w: e.contentRect.width, h: e.contentRect.height }));
    ro.observe(box.current);
    return () => ro.disconnect();
  }, []);

  const data = useMemo(() => buildGraph(all ?? [], { focus, depth, hidden, showOrphans }), [all, hidden, focus, depth, showOrphans]);

  const prefs = usePreferences();
  // Re-read when the appearance changes: the canvas cannot use CSS variables directly.
  const labelColor = useMemo(() => getComputedStyle(document.documentElement).getPropertyValue('--fg').trim() || '#333', [prefs]);

  const toggle = (t: string) =>
    setHidden((h) => {
      const n = new Set(h);
      if (n.has(t)) n.delete(t);
      else n.add(t);
      return n;
    });

  return (
    <div className="page graph-page">
      <div className="page-head">
        <h1>🕸️ Graph</h1>
        {focus && (
          <>
            <span className="muted">
              around <b>{all?.find((o) => o.id === focus)?.title ?? '…'}</b>
            </span>
            <label className="small">
              depth{' '}
              <select value={depth} onChange={(e) => setDepth(Number(e.target.value))}>
                {[1, 2, 3, 4].map((d) => (
                  <option key={d}>{d}</option>
                ))}
              </select>
            </label>
            <button className="link-btn" onClick={() => navigate('/graph')}>
              Show all
            </button>
          </>
        )}
        {!focus && (
          <label className="small">
            <input type="checkbox" checked={showOrphans} onChange={(e) => setShowOrphans(e.target.checked)} /> unlinked objects
          </label>
        )}
        <span className="spacer" />
        {BUILTIN_TYPES.map((t) => (
          <button key={t.name} className={`type-toggle ${hidden.has(t.name) ? 'off' : ''}`} style={{ '--type-color': t.color } as React.CSSProperties} onClick={() => toggle(t.name)}>
            {t.icon} {t.plural}
          </button>
        ))}
      </div>
      <div className="graph-box" ref={box}>
        {data.nodes.length === 0 ? (
          <div className="empty-page">No links yet. Select text in a note and turn it into a task or person to start building your graph.</div>
        ) : (
          <ForceGraph2D<GNode>
            width={size.w}
            height={size.h}
            graphData={data}
            nodeId="id"
            nodeLabel={(n) => `${getType(n.type).label}: ${n.title}`}
            linkColor={() => 'rgba(128,128,128,0.35)'}
            linkDirectionalArrowLength={3}
            linkDirectionalArrowRelPos={1}
            onNodeClick={(n) => navigate(`/o/${n.id}`)}
            nodeCanvasObject={(n, ctx, scale) => {
              const r = 4 + Math.sqrt(n.degree) * 2 + (n.id === focus ? 3 : 0);
              ctx.beginPath();
              ctx.arc(n.x!, n.y!, r, 0, 2 * Math.PI);
              ctx.fillStyle = getType(n.type).color;
              ctx.fill();
              if (n.id === focus) {
                ctx.lineWidth = 2 / scale;
                ctx.strokeStyle = '#fff';
                ctx.stroke();
              }
              if (scale > 0.9 || n.degree > 2 || n.id === focus) {
                const fs = 11 / scale;
                ctx.font = `${fs}px system-ui, sans-serif`;
                ctx.textAlign = 'center';
                ctx.textBaseline = 'top';
                ctx.fillStyle = labelColor;
                const label = n.title.length > 32 ? n.title.slice(0, 30) + '…' : n.title;
                ctx.fillText(label, n.x!, n.y! + r + 2 / scale);
              }
            }}
            nodePointerAreaPaint={(n, color, ctx) => {
              ctx.fillStyle = color;
              ctx.beginPath();
              ctx.arc(n.x!, n.y!, 8 + Math.sqrt(n.degree) * 2, 0, 2 * Math.PI);
              ctx.fill();
            }}
          />
        )}
      </div>
    </div>
  );
}
