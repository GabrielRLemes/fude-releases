// Visual de um node do grafo: cabecalho colorido por categoria com icone do tipo, botao recolher/expandir,
// uma linha explicando o que faz, portas e o resumo (no maximo 2 linhas: nunca empurra os vizinhos).

import { CaretDownIcon, CaretRightIcon, WarningIcon } from '@phosphor-icons/react';
import { Handle, Position, useUpdateNodeInternals, type Node, type NodeProps } from '@xyflow/react';
import { memo, useEffect, useRef } from 'react';
import type { NodeDef, SocketDef } from '../../core/catalog';
import type { GNode } from '../../core/types';
import { NodeIcon } from '../icons';
import { fold, helpOf } from '../nodeHelp';
import { useUi } from '../layout/uiStore';
import { useEditor } from '../store';

export type VNData = { node: GNode; def: NodeDef; graphId: string; summary: string; issues: number; linkedReturn: boolean };

const socketClass = (s: SocketDef) => (s.kind === 'flow' ? 'sock-flow' : `sock-data sock-${s.dataType}`);
export const catClass = (c: string) => `cat-${fold(c).replace(/[^a-z]/g, '')}`;

export const VNNodeView = memo(function VNNodeView({ id, data, selected }: NodeProps<Node<VNData>>) {
  const { def, node, summary, issues, graphId } = data;
  const ins = def.inputs(node.data);
  const outs = def.outputs(node.data);
  const collapsed = node.collapsed === true;
  const help = helpOf(node.type);
  const updateInternals = useUpdateNodeInternals();
  // portas mudam de lugar ao recolher e ao ganhar ou perder opcoes: o React Flow precisa medir de novo para os fios
  // acompanharem (ao nascer ele ja mede sozinho; pedir de novo em cada node novo custa o grafo inteiro vezes ele mesmo)
  const ports = `${collapsed}|${ins.map((s) => s.id).join()}|${outs.map((s) => s.id).join()}`;
  const measured = useRef(ports);
  useEffect(() => {
    if (measured.current === ports) return;
    measured.current = ports;
    updateInternals(id);
  }, [ports, id, updateInternals]);

  // node arrastado sobre um fio: acende as portas que vao ligar
  const hint = useUi((s) => (s.insertHint?.nodeId === node.id ? s.insertHint : null));
  const hl = (s: SocketDef, side: 'in' | 'out') => (hint && (side === 'in' ? hint.inHandle : hint.outHandle) === s.id ? ' is-insert' : '');

  const toggle = () => useEditor.getState().setNodeCollapsed({ graphId, nodeId: node.id }, !collapsed);

  return (
    <div className={`vn-node ${catClass(def.category)} ${selected ? 'is-selected' : ''} ${collapsed ? 'is-collapsed' : ''}`}>
      <div className="vn-head" onDoubleClick={toggle}>
        <button
          className="vn-fold nodrag"
          title={collapsed ? 'Expandir' : 'Recolher'}
          aria-label={collapsed ? 'Expandir node' : 'Recolher node'}
          aria-expanded={!collapsed}
          onClick={(e) => {
            e.stopPropagation();
            toggle();
          }}
          onDoubleClick={(e) => e.stopPropagation()}
        >
          {collapsed ? <CaretRightIcon weight="bold" /> : <CaretDownIcon weight="bold" />}
        </button>
        <NodeIcon type={node.type} />
        <span className="vn-title">{def.label}</span>
        {collapsed && summary && <span className="vn-head-sum">{summary}</span>}
        {issues > 0 && (
          <span className="vn-issue" title="Problemas: veja a aba Problemas">
            <WarningIcon weight="fill" />
            {issues}
          </span>
        )}
      </div>
      {collapsed ? (
        // recolhido: todas as portas no meio da borda (os fios continuam ligados)
        <>
          {ins.map((s) => (
            <Handle key={s.id} type="target" position={Position.Left} id={s.id} className={`${socketClass(s)} vn-port-stack${hl(s, 'in')}`} />
          ))}
          {outs.map((s) => (
            <Handle key={s.id} type="source" position={Position.Right} id={s.id} className={`${socketClass(s)} vn-port-stack${hl(s, 'out')}`} />
          ))}
        </>
      ) : (
        <>
          {help && (
            <div className="vn-desc" title={help.line}>
              {help.line}
            </div>
          )}
          <div className="vn-body">
            <div className="vn-col">
              {ins.map((s) => (
                <div key={s.id} className="vn-sock vn-in">
                  <Handle type="target" position={Position.Left} id={s.id} className={socketClass(s) + hl(s, 'in')} />
                  <span>{s.label || '\u00a0'}</span>
                </div>
              ))}
            </div>
            <div className="vn-col vn-col-out">
              {outs.map((s) => (
                <div key={s.id} className="vn-sock vn-out">
                  <span>{s.label || '\u00a0'}{(s.id === 'back' || s.id === 'none') && !data.linkedReturn && ' → menu'}</span>
                  <Handle type="source" position={Position.Right} id={s.id} className={socketClass(s) + hl(s, 'out')} />
                </div>
              ))}
            </div>
          </div>
          {summary && (
            <div className="vn-summary" title={summary}>
              {summary}
            </div>
          )}
        </>
      )}
    </div>
  );
});
