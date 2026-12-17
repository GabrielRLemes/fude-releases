import { getDef } from '../core/catalog';
import { configOf, nodesOfType } from '../core/graph';
import { newId } from '../core/ids';
import { DEFAULT_SAVE_CONFIG } from '../core/systems/api';
import type { Project } from '../core/types';
import { NumberInput } from './NumberInput';
import { useEditor } from './store';

/** Cria a configuração só na primeira edição. O mesmo Desfazer remove o node e a mudança. */
export function setSaveOption(project: Project, key: string, value: boolean | number) {
  const found = nodesOfType(project, 'saveConfig')[0];
  if (found) {
    found.node.data[key] = value;
    return;
  }
  let graph = project.graphs.find(g => g.kind === 'system');
  if (!graph) {
    graph = { id: newId('g'), name: 'Sistema', kind: 'system', nodes: [], edges: [] };
    project.graphs.push(graph);
  }
  const y = graph.nodes.reduce((bottom, node) => Math.max(bottom, node.position.y + 320), 320);
  graph.nodes.push({
    id: newId('n'), type: 'saveConfig', position: { x: 0, y },
    data: { ...DEFAULT_SAVE_CONFIG, [key]: value },
  });
}

export function SaveSettings({ project }: { project: Project }) {
  const mutate = useEditor(s => s.mutate);
  const config = configOf(project, 'saveConfig', DEFAULT_SAVE_CONFIG);
  return (
    <section aria-label="Partidas salvas">
      <div className="section-title">Partidas salvas</div>
      {getDef('saveConfig')!.fields.map(f => {
        const value = config[f.key as keyof typeof config];
        const set = (v: boolean | number) => mutate(p => setSaveOption(p, f.key, v), 'Editar partidas salvas');
        return f.type === 'bool' ? (
          <label key={f.key} className="inline toggle">
            <input type="checkbox" checked={value === true} onChange={e => set(e.target.checked)} /> {f.label}
          </label>
        ) : (
          <label key={f.key} className="field">
            <span>{f.label}</span>
            <NumberInput value={value} onChange={v => set(Math.round(v))} f={f} />
          </label>
        );
      })}
      {config.autosaveSlots === 0 && <small className="hint">Sem espaços automáticos, o jogo só salva a pedido.</small>}
    </section>
  );
}
