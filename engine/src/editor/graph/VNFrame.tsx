// Moldura (grupo) do grafo: retangulo com titulo e cor, atras dos nodes. Arrastar pelo titulo leva junto
// os nodes que estao inteiros dentro (o Canvas cuida disso); bordas redimensionam; duplo-clique no titulo edita.

import { NodeResizer, NodeToolbar, Position, type Node, type NodeProps } from '@xyflow/react';
import { memo, useEffect, useRef, useState } from 'react';
import type { GraphFrame } from '../../core/types';
import { useEditor } from '../store';

export type VNFrameData = { frame: GraphFrame; graphId: string };
export type VNFrameType = Node<VNFrameData, 'frame'>;

/** prefixo do id do node visual (nao colide com ids de node do grafo) */
export const FRAME_PREFIX = 'frame:';
export const FRAME_MIN = { w: 160, h: 90 };
export const FRAME_COLORS = ['#3fb8a9', '#5aa8e0', '#a98be0', '#e05aa8', '#e0705a', '#e0b35a', '#8bc46a', '#9aa3ad'] as const;

export const VNFrameView = memo(function VNFrameView({ data, selected }: NodeProps<VNFrameType>) {
  const { frame, graphId } = data;
  const [editing, setEditing] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (editing) input.current?.select();
  }, [editing]);

  const update = (patch: Partial<Omit<GraphFrame, 'id'>>) => useEditor.getState().updateFrame(graphId, frame.id, patch);
  const commitTitle = (v: string) => {
    setEditing(false);
    const t = v.trim();
    if (t && t !== frame.title) update({ title: t.slice(0, 80) });
  };

  return (
    <div className={`vn-frame ${selected ? 'is-selected' : ''}`} style={{ ['--f' as string]: frame.color }}>
      <NodeResizer
        isVisible={selected}
        minWidth={FRAME_MIN.w}
        minHeight={FRAME_MIN.h}
        lineClassName="vn-frame-line"
        handleClassName="vn-frame-handle"
        onResizeEnd={(_, p) => update({ x: Math.round(p.x), y: Math.round(p.y), w: Math.round(p.width), h: Math.round(p.height) })}
      />
      <NodeToolbar isVisible={selected && !editing} position={Position.Top} align="start" className="vn-frame-colors">
        {FRAME_COLORS.map((c) => (
          <button
            key={c}
            className={`swatch ${c === frame.color ? 'on' : ''}`}
            style={{ background: c }}
            title="Cor da moldura"
            aria-label={`Cor ${c}`}
            onClick={() => update({ color: c })}
          />
        ))}
      </NodeToolbar>
      <div className="vn-frame-head" onDoubleClick={() => setEditing(true)} title="Arraste para mover o grupo · duplo-clique para renomear">
        {editing ? (
          <input
            ref={input}
            className="nodrag"
            defaultValue={frame.title}
            maxLength={80}
            aria-label="Título da moldura"
            onBlur={(e) => commitTitle(e.currentTarget.value)}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === 'Enter') commitTitle(e.currentTarget.value);
              if (e.key === 'Escape') setEditing(false);
            }}
          />
        ) : (
          <span>{frame.title}</span>
        )}
      </div>
    </div>
  );
});
