// Registro dos paineis: o que cada PanelId mostra. Dados derivados (problemas) chegam por contexto.

import { createContext, lazy, Suspense, useContext } from 'react';
import type { ValidationIssue } from '../../core/types';
import { PreviewPanel } from '../../preview/PreviewPanel';
import { Canvas } from '../Canvas';
import { HAS_GENERATOR } from '../../edition';
import { Inspector } from '../Inspector';
import { InterfacePanel } from '../InterfacePanel';
import { Palette } from '../Palette';
import { ChaptersPanel, ChapterSelect } from '../panels/ChaptersPanel';
import { ComparePanel } from '../panels/ComparePanel';
import { EndingsPanel } from '../panels/EndingsPanel';
import { PathPanel } from '../panels/PathPanel';
import { ScriptPanel } from '../panels/ScriptPanel';
import { StoryboardPanel } from '../panels/StoryboardPanel';
import { TranslatePanel } from '../panels/TranslatePanel';
import { isLabId, labById } from '../../labs/registry';
import { usePrefs } from '../prefs';
import { CrashGuard } from '../CrashGuard';
import { AssetsPanel } from '../panels/AssetsPanel';
import { CharactersPanel, ProblemsPanel, VariablesPanel } from '../ProjectPanels';
import { useEditor } from '../store';
import { closePanel, type PanelId } from './model';
import { useUi } from './uiStore';
import { PlusIcon } from '@phosphor-icons/react';

export interface WorkbenchData {
  issues: ValidationIssue[];
  issuesByNode: Map<string, number>;
}
export const WorkbenchCtx = createContext<WorkbenchData>({ issues: [], issuesByNode: new Map() });

function GraphPane() {
  const { issuesByNode } = useContext(WorkbenchCtx);
  const openQuickAdd = useUi((s) => s.openQuickAdd);
  return (
    <div className="graph-pane">
      <div className="graph-bar">
        <ChapterSelect />
        <span className="grow" />
        <button className="ghost" aria-label="Adicionar node" title="Buscar e adicionar node (Espaço, Tab ou Ctrl+K com o mouse no grafo)" onClick={() => openQuickAdd(null)}>
          <PlusIcon size={14} weight="bold" /> <span className="lbl">Adicionar node</span>
        </button>
      </div>
      <Canvas issuesByNode={issuesByNode} />
    </div>
  );
}

function PreviewPane() {
  const projectId = useEditor((s) => s.project?.meta.projectId);
  return <PreviewPanel key={projectId} />;
}

// so a edicao full carrega o gerador; na lite o import some do build
const GeneratorWindow = HAS_GENERATOR ? lazy(() => import('../generator/GeneratorWindow').then((m) => ({ default: m.GeneratorWindow }))) : null;

/** o painel esta numa janela destacada (etapa 5) */
export const InPopoutCtx = createContext(false);

function GeneratorPane() {
  const setLayout = usePrefs((s) => s.setLayout);
  const dockBack = usePrefs((s) => s.dockBack);
  const full = useUi((s) => s.genFullscreen);
  const setFull = useUi((s) => s.setGenFullscreen);
  const popped = useContext(InPopoutCtx);
  if (!GeneratorWindow) return null;
  // na janela destacada: sem tela cheia; fechar = devolver a janela principal
  if (popped) return <Suspense fallback={null}><GeneratorWindow docked onClose={() => dockBack('generator')} /></Suspense>;
  return <Suspense fallback={null}><GeneratorWindow docked={!full} onToggleFullscreen={() => setFull(!full)} onClose={() => { setFull(false); setLayout((l) => closePanel(l, 'generator')); }} /></Suspense>;
}

export function PanelView({ id }: { id: PanelId }) {
  return <CrashGuard><PanelBody id={id} /></CrashGuard>;
}

function PanelBody({ id }: { id: PanelId }) {
  const { issues } = useContext(WorkbenchCtx);
  switch (id) {
    case 'graph':
      return <GraphPane />;
    case 'inspector':
      return <Inspector issues={issues} />;
    case 'preview':
      return <PreviewPane />;
    case 'palette':
      return <Palette />;
    case 'chapters':
      return <ChaptersPanel />;
    case 'characters':
      return <CharactersPanel />;
    case 'variables':
      return <VariablesPanel />;
    case 'assets':
      return <AssetsPanel />;
    case 'gameUi':
      return <InterfacePanel />;
    case 'problems':
      return <ProblemsPanel issues={issues} />;
    case 'path':
      return <PathPanel />;
    case 'endings':
      return <EndingsPanel />;
    case 'compare':
      return <ComparePanel />;
    case 'script':
      return <ScriptPanel />;
    case 'translate':
      return <TranslatePanel />;
    case 'storyboard':
      return <StoryboardPanel />;
    case 'generator':
      return <GeneratorPane />;
    default:
      return isLabId(id) ? <>{labById(id)?.render() ?? null}</> : null;
  }
}
