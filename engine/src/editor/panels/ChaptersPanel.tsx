// Capitulos: lista dos grafos de historia (arrasta para reordenar) + grafo do sistema separado.
// ChapterSelect: seletor compacto usado na barra do grafo.

import { useState } from 'react';
import type { Graph } from '../../core/types';
import { askConfirm, askText } from '../dialogs';
import { useEditor } from '../store';
import { CopyIcon, GearIcon, PencilSimpleIcon, TrashIcon } from '@phosphor-icons/react';

const many = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;
const countOf = (g: Graph, type: string) => g.nodes.filter((n) => n.type === type).length;

export function ChaptersPanel() {
  const project = useEditor((s) => s.project);
  const activeId = useEditor((s) => s.activeGraphId);
  const { setActiveGraph, addGraph, renameGraph, removeGraph, moveGraph, duplicateGraph } = useEditor.getState();
  const [drag, setDrag] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  if (!project) return null;
  const story = project.graphs.filter((g) => g.kind === 'story');
  const system = project.graphs.filter((g) => g.kind === 'system');

  const rename = async (g: Graph) => {
    const n = (await askText('Renomear capítulo:', g.name))?.trim();
    if (n) renameGraph(g.id, n);
  };
  const row = (g: Graph, i: number, list: Graph[]) => (
    <div
      key={g.id}
      className={`chapter ${g.id === activeId ? 'on' : ''} ${over === g.id && drag !== g.id ? 'drag-over' : ''}`}
      draggable={list.length > 1}
      onDragStart={(e) => {
        setDrag(g.id);
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('application/vn-chapter', g.id);
      }}
      onDragEnd={() => {
        setDrag(null);
        setOver(null);
      }}
      onDragOver={(e) => {
        if (!drag || project.graphs.find((x) => x.id === drag)?.kind !== g.kind) return;
        e.preventDefault();
        setOver(g.id);
      }}
      onDrop={(e) => {
        e.preventDefault();
        if (drag && drag !== g.id) moveGraph(drag, i);
        setDrag(null);
        setOver(null);
      }}
      onClick={() => setActiveGraph(g.id)}
      onDoubleClick={() => void rename(g)}
      title="Clique para abrir · duplo clique renomeia · arraste para reordenar"
    >
      <span className="name">
        {g.kind === 'system' ? <GearIcon size="1em" className="sys" /> : `${i + 1}. `}
        {g.name}
      </span>
      <span className="meta">
        {many(countOf(g, 'dialogue'), 'fala')} · {many(countOf(g, 'choice'), 'escolha')}
      </span>
      <span className="acts" onClick={(e) => e.stopPropagation()}>
        <button title="Renomear" onClick={() => void rename(g)}>
          <PencilSimpleIcon size={14} />
        </button>
        {g.kind === 'story' && (
          <button
            title="Duplicar"
            onClick={async () => {
              const n = (await askText('Nome da cópia:', `${g.name} (cópia)`))?.trim();
              if (n) duplicateGraph(g.id, n);
            }}
          >
            <CopyIcon size={14} />
          </button>
        )}
        {list.length > 1 && (
          <button
            title="Apagar"
            onClick={async () => {
              if (await askConfirm(`Apagar o capítulo "${g.name}" e todos os seus nodes?`, 'Apagar')) removeGraph(g.id);
            }}
          >
            <TrashIcon size={14} />
          </button>
        )}
      </span>
    </div>
  );

  return (
    <div className="panel chapters">
      <div className="section-title">Capítulos da história</div>
      {story.map((g, i) => row(g, i, story))}
      <button
        className="wide"
        onClick={async () => {
          const n = (await askText('Nome do novo capítulo:', `Capítulo ${story.length + 1}`))?.trim();
          if (n) addGraph('story', n);
        }}
      >
        + Novo capítulo
      </button>
      {system.length > 0 && (
        <>
          <div className="section-title">Sistema do jogo</div>
          <p className="hint">Menus, saves e telas do jogo (fora da história).</p>
          {system.map((g, i) => row(g, i, system))}
        </>
      )}
    </div>
  );
}

export function ChapterSelect() {
  const graphs = useEditor((s) => s.project?.graphs) ?? [];
  const activeId = useEditor((s) => s.activeGraphId);
  const setActiveGraph = useEditor((s) => s.setActiveGraph);
  const story = graphs.filter((g) => g.kind === 'story');
  return (
    <select value={activeId ?? ''} onChange={(e) => setActiveGraph(e.target.value)} title="Capítulo aberto no grafo">
      <optgroup label="História">
        {story.map((g, i) => (
          <option key={g.id} value={g.id}>
            {i + 1}. {g.name}
          </option>
        ))}
      </optgroup>
      <optgroup label="Sistema">
        {graphs
          .filter((g) => g.kind === 'system')
          .map((g) => (
            <option key={g.id} value={g.id}>
              ⚙ {g.name}
            </option>
          ))}
      </optgroup>
    </select>
  );
}
