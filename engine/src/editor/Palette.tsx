// Paleta de nodes: favoritos e recentes no topo, categorias coloridas, uma linha de explicacao, efeitos
// agrupados num item expansivel e, ao passar o mouse, um cartao com o exemplo (animado quando ha) do node.
// Clique adiciona no centro do grafo ou no lugar livre mais perto (nao empilha).

import { useReactFlow } from '@xyflow/react';
import { StarIcon } from '@phosphor-icons/react';
import { useMemo, useState } from 'react';
import { NODE_DEFS, type Category, type NodeDef } from '../core/catalog';
import { FxPreview, hasFxPreview } from './fxPreview';
import { centerWant, placeFree } from './graph/place';
import { catClass } from './graph/VNNode';
import { NodeIcon } from './icons';
import { fold, helpOf, searchText } from './nodeHelp';
import { usePrefs } from './prefs';
import { activeGraph, useEditor } from './store';

const ORDER: Category[] = ['Estrutura', 'Texto', 'Cena', 'Efeitos', 'Lógica', 'Áudio', 'Sistema', 'Configuração'];

export function Palette() {
  const graph = useEditor(activeGraph);
  const addNode = useEditor((s) => s.addNode);
  const reducedMotion = usePrefs((s) => s.reducedMotion);
  const favNodes = usePrefs((s) => s.favNodes);
  const recentNodes = usePrefs((s) => s.recentNodes);
  const { toggleFav, pushRecent } = usePrefs.getState();
  const rf = useReactFlow();
  const [q, setQ] = useState('');
  const [fxOpen, setFxOpen] = useState(false);
  const [hover, setHover] = useState<{ d: NodeDef; x: number; x0: number; y: number } | null>(null);

  const groups = useMemo(() => {
    if (!graph) return [];
    const terms = fold(q.trim()).split(/\s+/).filter(Boolean);
    const defs = NODE_DEFS.filter((d) => d.graphKinds.includes(graph.kind) && terms.every((t) => searchText(d.type, d.label).includes(t)));
    return ORDER.map((cat) => ({ cat, defs: defs.filter((d) => d.category === cat) })).filter((g) => g.defs.length);
  }, [graph, q]);

  /** favoritos e recentes (so sem busca), filtrados pelo tipo de grafo */
  const quick = useMemo(() => {
    if (!graph || q.trim()) return null;
    const pick = (types: string[]) => types.map((t) => NODE_DEFS.find((d) => d.type === t)).filter((d): d is NodeDef => !!d && d.graphKinds.includes(graph.kind));
    const fav = pick(favNodes);
    const recent = pick(recentNodes).filter((d) => !fav.includes(d));
    return fav.length || recent.length ? { fav, recent } : null;
  }, [graph, q, favNodes, recentNodes]);

  const add = (type: string) => {
    if (addNode(type, placeFree(rf, centerWant(rf), type))) pushRecent(type);
  };

  const item = (d: NodeDef) => {
    const h = helpOf(d.type);
    return (
      <div
        key={d.type}
        className={`pal-item ${catClass(d.category)}`}
        draggable
        onDragStart={(e) => {
          setHover(null);
          e.dataTransfer.setData('application/vn-node', d.type);
          e.dataTransfer.effectAllowed = 'copy';
        }}
        onClick={() => add(d.type)}
        onMouseEnter={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          setHover({ d, x: r.right + 8, x0: r.left - 8, y: r.top });
        }}
        onMouseLeave={() => setHover(null)}
      >
        <span className="ico">
          <NodeIcon type={d.type} />
        </span>
        <div style={{ minWidth: 0, flex: 1, display: 'flex', flexDirection: 'column' }}>
          <span className="t">{d.label}</span>
          {h && <span className="d">{h.line}</span>}
        </div>
        <button
          className={`pal-fav ${favNodes.includes(d.type) ? 'on' : ''}`}
          title={favNodes.includes(d.type) ? 'Tirar dos favoritos' : 'Favoritar'}
          aria-label={favNodes.includes(d.type) ? `Tirar ${d.label} dos favoritos` : `Favoritar ${d.label}`}
          aria-pressed={favNodes.includes(d.type)}
          onClick={(e) => {
            e.stopPropagation();
            toggleFav(d.type);
          }}
          draggable={false}
        >
          <StarIcon weight={favNodes.includes(d.type) ? 'fill' : 'regular'} />
        </button>
      </div>
    );
  };

  return (
    <div className="palette">
      <input className="search" placeholder="Buscar node…" value={q} onChange={(e) => setQ(e.target.value)} />
      <p className="hint">Arraste para o grafo ou clique. No grafo: Espaço abre a busca.</p>
      {quick && (
        <div className="pal-group pal-quick">
          {quick.fav.length > 0 && <div className="pal-cat">Favoritos</div>}
          {quick.fav.map(item)}
          {quick.recent.length > 0 && <div className="pal-cat">Recentes</div>}
          {quick.recent.map(item)}
        </div>
      )}
      {groups.map((g) => (
        <div key={g.cat} className={`pal-group ${catClass(g.cat)}`}>
          <div className="pal-cat">{g.cat}</div>
          {g.cat === 'Efeitos' && !q ? (
            <>
              <button className="pal-toggle" onClick={() => setFxOpen((v) => !v)} aria-expanded={fxOpen}>
                {fxOpen ? '▾' : '▸'} Efeitos visuais ({g.defs.length})
              </button>
              {fxOpen && <div className="pal-sub">{g.defs.map(item)}</div>}
            </>
          ) : (
            g.defs.map(item)
          )}
        </div>
      ))}
      {hover && <HoverCard d={hover.d} x={hover.x} x0={hover.x0} y={hover.y} reducedMotion={reducedMotion} />}
    </div>
  );
}

function HoverCard({ d, x, x0, y, reducedMotion }: { d: NodeDef; x: number; x0: number; y: number; reducedMotion: boolean }) {
  const h = helpOf(d.type);
  const preview = hasFxPreview(d.type);
  const W = 280;
  const left = x + W > innerWidth - 8 ? Math.max(8, x0 - W) : x;
  const top = Math.max(8, Math.min(y, innerHeight - (preview ? 300 : 150)));
  return (
    <div className={`pal-hover ${catClass(d.category)}`} style={{ left, top, width: W }}>
      <h4>
        <NodeIcon type={d.type} /> {d.label}
      </h4>
      {preview && <FxPreview nodeType={d.type} data={d.defaults()} width={W - 16} reducedMotion={reducedMotion} />}
      {h && <p>{h.line}</p>}
      {h && <p className="ex">{h.example}</p>}
    </div>
  );
}
