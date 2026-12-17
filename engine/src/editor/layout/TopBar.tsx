// Barra de cima: marca, menus Arquivo/Editar/Exibir/Ajuda, projeto + estado do salvamento, desfazer/refazer,
// espacos de trabalho, problemas, Gerar e Jogar.

import { useCallback, useState } from 'react';
import { BRAND } from '../../brand';
import { desktop } from '../../desktopApi';
import { askConfirm, askText, notify } from '../dialogs';
import { usePrefs, UI_SCALE, type EdgeAnim, type EdgeShape, type GridStyle, type NodeShape } from '../prefs';
import { FudeArt } from '../fude';
import { PanelIcon } from '../icons';
import { ArrowSquareOutIcon, ArrowUUpLeftIcon, ArrowUUpRightIcon, CaretDownIcon, CheckCircleIcon, PlayIcon, SparkleIcon, WarningIcon, XCircleIcon } from '@phosphor-icons/react';
import { useEditor } from '../store';
import { Menu, type MenuEntry } from './Menu';
import { openPanel, closePanel, areaOf, isPoppable, PANEL_IDS, panelLabel, POPPABLE, WORKSPACES, type PanelId } from './model';
import { allLabs, labById } from '../../labs/registry';
import { focusPopout } from './PopoutHost';
import { commandList } from '../commands';
import { EDITION, HAS_GENERATOR } from '../../edition';
import type { ProjectEntry } from '../projectStore';
import { useModal, useUi } from './uiStore';

const HOME = '\u0000home';
const pct = (x: number) => `${Math.round(x * 100)}%`;

/** acoes de projeto que o App implementa (tela inicial, .feng, pacote) */
export interface FileActions {
  entries: ProjectEntry[];
  goHome: () => void;
  newProject: (where?: 'default' | 'pick') => Promise<void>;
  openFile: () => Promise<void>;
  open: (ref: string) => void;
  duplicate: () => Promise<void>;
  exportPackage: (format: 'feng' | 'zip') => Promise<void>;
  saveAs: () => Promise<void>;
  save: () => Promise<void>;
  reveal: (ref?: string) => void;
}

export function TopBar({ file, errorCount, warnCount }: {
  file: FileActions;
  errorCount: number;
  warnCount: number;
}) {
  const s = useEditor();
  const prefs = usePrefs();
  const ui = useUi();
  const [about, setAbout] = useState<{ version: string; electron: string; projectsDir: string } | null>(null);
  useModal(!!about, useCallback(() => setAbout(null), []));
  const total = errorCount + warnCount;

  const recent = file.entries.filter((e) => !e.missing).slice(0, 8);
  const state = s.saving ? 'Salvando…' : s.dirty ? 'Alterações pendentes' : 'Salvo';
  const saveOptions = (): MenuEntry[] => [
    { label: 'Salvar como…', kbd: 'Ctrl+Shift+S', disabled: !s.store.desktop, onClick: () => void file.saveAs(),
      title: 'Cria uma cópia em outra pasta e continua a edição nela.' },
    { label: 'Exportar arquivo único (.feng)…', disabled: !s.store.desktop, onClick: () => void file.exportPackage('feng'),
      title: 'Para levar o projeto completo a outro computador em um só arquivo.' },
    { label: 'Exportar pasta organizada (.zip)…', disabled: !s.store.desktop, onClick: () => void file.exportPackage('zip'),
      title: 'Para extrair o projeto com os nomes e as pastas do painel Arquivos.' },
    { label: 'Mostrar na pasta', disabled: !s.store.desktop, onClick: () => file.reveal() },
  ];
  const arquivo = (): MenuEntry[] => [
    { label: 'Tela inicial', onClick: file.goHome },
    { sep: true },
    { label: 'Novo projeto…', onClick: () => void file.newProject() },
    { label: 'Novo em outra pasta…', disabled: !s.store.desktop, onClick: () => void file.newProject('pick') },
    { label: 'Abrir projeto…', disabled: !s.store.desktop, onClick: () => void file.openFile() },
    { heading: 'Recentes' },
    ...recent.map((e) => ({ label: e.title, title: e.location, checked: e.ref === s.projectName, onClick: () => file.open(e.ref) })),
    { sep: true },
    { label: 'Salvar', kbd: 'Ctrl+S', disabled: s.saving, onClick: () => void file.save() },
    ...saveOptions(),
    { label: 'Duplicar projeto…', onClick: () => void file.duplicate() },
    { label: 'Abrir pasta de projetos', disabled: !desktop.isDesktop, onClick: () => void desktop.openProjectsFolder() },
    { sep: true },
    { label: 'Recarregar', kbd: 'Ctrl+R', onClick: () => void desktop.reload() },
    { label: 'Sair', disabled: !desktop.isDesktop, onClick: () => void desktop.quit() },
  ];

  const editar = (): MenuEntry[] => {
    const cmds = new Map(commandList().map((c) => [c.id, c]));
    const item = (id: string): MenuEntry => {
      const c = cmds.get(id)!;
      return { label: c.label, kbd: c.kbd, disabled: c.enabled ? !c.enabled() : false, onClick: c.run };
    };
    return [
      item('undo'),
      item('redo'),
      { sep: true },
      item('cut'),
      item('copy'),
      item('paste'),
      item('dup'),
      item('del'),
      { sep: true },
      item('all'),
      item('frame'),
      { sep: true },
      { label: 'Adicionar node…', kbd: 'Espaço', onClick: () => ui.openQuickAdd(null) },
      { label: 'Buscar tudo…', kbd: 'Ctrl+K', onClick: () => ui.openQuickAdd(null, { full: true }) },
    ];
  };

  const setScale = (v: number) => prefs.set({ uiScale: Math.round(Math.min(UI_SCALE.max, Math.max(UI_SCALE.min, v)) * 100) / 100 });
  const choice = <T extends string>(cur: T, opts: [T, string][], apply: (v: T) => void): MenuEntry[] =>
    opts.map(([v, label]) => ({ label, checked: cur === v, onClick: () => apply(v) }));

  const exibir = (): MenuEntry[] => [
    { heading: 'Espaço de trabalho' },
    ...Object.entries(WORKSPACES).map(([id, w]) => ({ label: w.label, title: w.hint, checked: prefs.workspace === id, onClick: () => prefs.useWorkspace(id) })),
    ...Object.keys(prefs.custom).map((id) => ({ label: `★ ${id}`, checked: prefs.workspace === id, onClick: () => prefs.useWorkspace(id) })),
    {
      label: 'Salvar layout atual como…',
      onClick: async () => {
        const n = (await askText('Nome do espaço de trabalho:', 'Meu layout'))?.trim();
        if (!n) return;
        if (WORKSPACES[n]) return void notify('Esse nome é de um espaço pronto. Escolha outro.');
        prefs.saveWorkspace(n);
      },
    },
    ...(prefs.custom[prefs.workspace]
      ? [{ label: `Apagar "${prefs.workspace}"`, onClick: async () => (await askConfirm(`Apagar o espaço "${prefs.workspace}"?`, 'Apagar')) && prefs.deleteWorkspace(prefs.workspace) }]
      : []),
    { label: 'Restaurar layout do espaço', onClick: () => prefs.resetLayout() },
    { sep: true },
    { heading: 'Painéis' },
    ...[...PANEL_IDS, ...(prefs.labs.filter((x) => labById(x)) as PanelId[])].map((p) => {
      const at = areaOf(prefs.layout, p);
      const away = isPoppable(p) && !!prefs.popouts[p];
      return {
        label: away ? `${panelLabel(p)}  ·  em outra janela` : panelLabel(p),
        icon: <PanelIcon id={p} />,
        checked: !!at || away,
        title: away ? 'Clique para trazer de volta à janela principal' : undefined,
        onClick: () =>
          away ? prefs.dockBack(p) : prefs.setLayout((l) => (at ? closePanel(l, p) : openPanel(l, p))),
      };
    }),
    ...(POPPABLE.length
      ? [
          { heading: 'Outra janela' },
          ...POPPABLE.map((p) => ({
            label: prefs.popouts[p] ? `Devolver ${panelLabel(p)} à janela principal` : `Levar ${panelLabel(p)} para outra janela`,
            icon: <ArrowSquareOutIcon size="1.15em" />,
            onClick: () => (prefs.popouts[p] ? prefs.dockBack(p) : prefs.popOut(p)),
          })),
        ]
      : []),
    ...(allLabs().length
      ? [
          { heading: 'Recursos em teste' },
          ...allLabs().map((lab) => ({
            label: `${lab.label} (teste)`,
            title: lab.hint,
            icon: <PanelIcon id={lab.id} />,
            checked: prefs.labs.includes(lab.id),
            onClick: () => prefs.toggleLab(lab.id),
          })),
        ]
      : []),
    { sep: true },
    { heading: 'Escala da interface' },
    {
      custom: (
        <>
          <button className="icon" title="Diminuir (Ctrl+-)" onClick={() => setScale(prefs.uiScale - UI_SCALE.step)}>
            −
          </button>
          <input type="range" min={UI_SCALE.min} max={UI_SCALE.max} step={0.05} value={prefs.uiScale} onChange={(e) => setScale(Number(e.target.value))} style={{ flex: 1 }} />
          <button className="icon" title="Aumentar (Ctrl+=)" onClick={() => setScale(prefs.uiScale + UI_SCALE.step)}>
            +
          </button>
          <button className="icon" title="100% (Ctrl+0)" onClick={() => setScale(1)} style={{ minWidth: 48 }}>
            {pct(prefs.uiScale)}
          </button>
        </>
      ),
    },
    { heading: 'Densidade' },
    ...choice(prefs.density, [['comfortable', 'Confortável'], ['compact', 'Compacta']], (v) => prefs.set({ density: v })),
    { heading: 'Formato dos nodes' },
    ...choice<NodeShape>(prefs.nodeShape, [['square', 'Cantos retos'], ['soft', 'Levemente arredondados'], ['round', 'Bem arredondados']], (v) => prefs.set({ nodeShape: v })),
    { heading: 'Fios' },
    ...choice<EdgeShape>(prefs.edgeShape, [['smoothstep', 'Degrau com cantos suaves'], ['step', 'Degrau'], ['bezier', 'Curvos'], ['straight', 'Retos']], (v) => prefs.set({ edgeShape: v })),
    { heading: 'Animação dos fios' },
    ...choice<EdgeAnim>(prefs.edgeAnim, [['active', 'Só o caminho tocando na prévia'], ['all', 'Todos os fios'], ['none', 'Nenhuma']], (v) => prefs.set({ edgeAnim: v })),
    { heading: 'Fundo do grafo' },
    ...choice<GridStyle>(prefs.grid, [['lines', 'Linhas de grade'], ['dots', 'Pontos'], ['none', 'Liso']], (v) => prefs.set({ grid: v })),
    { heading: 'Cor de destaque' },
    {
      custom: (
        <>
          <input type="color" value={prefs.accent} onChange={(e) => prefs.set({ accent: e.target.value })} />
          <button onClick={() => prefs.set({ accent: BRAND.accent })}>Padrão</button>
        </>
      ),
    },
    { label: 'Reduzir animações', checked: prefs.reducedMotion, onClick: () => prefs.set({ reducedMotion: !prefs.reducedMotion }) },
    { sep: true },
    { label: 'Tela cheia', kbd: 'F11', onClick: () => void desktop.toggleFullscreen() },
    { label: 'Ferramentas de desenvolvedor', disabled: !desktop.isDesktop, onClick: () => void desktop.toggleDevTools() },
    { label: 'Restaurar todas as preferências', onClick: async () => (await askConfirm('Voltar escala, aparência e layouts ao padrão? (seus espaços salvos serão apagados)', 'Restaurar')) && prefs.resetAll() },
  ];

  const ajuda = (): MenuEntry[] => [
    { label: 'Atalhos de teclado', onClick: () => void notify(SHORTCUTS) },
    {
      label: `Sobre o ${BRAND.name}`,
      onClick: async () => setAbout(await desktop.about()),
    },
  ];

  const custom = Object.keys(prefs.custom);
  return (
    <header className="topbar">
      <span className="brand" title={BRAND.name}>
        <span className="brand-mark">{BRAND.logo ? <img src={BRAND.logo} alt="" width={22} height={22} /> : 'T3'}</span>
        <span className="brand-name">{BRAND.short}</span>
      </span>
      <nav className="menubar">
        <Menu label="Arquivo" items={arquivo} />
        <Menu label="Editar" items={editar} />
        <Menu label="Exibir" items={exibir} />
        <Menu label="Ajuda" items={ajuda} />
      </nav>
      <span className="sep" />
      <div className="project">
        <select
          value={s.projectName ?? ''}
          title="Projeto aberto"
          onChange={(e) => (e.target.value === HOME ? file.goHome() : file.open(e.target.value))}
        >
          {!recent.some((e) => e.ref === s.projectName) && <option value={s.projectName ?? ''}>{s.project?.meta.title}</option>}
          {recent.map((e) => (
            <option key={e.ref} value={e.ref}>{e.title}</option>
          ))}
          <option value={HOME}>Tela inicial…</option>
        </select>
        <div className="save-group">
          <button
            className={`save-state ${s.saving ? 'saving' : s.dirty ? 'dirty' : ''}`}
            title={`${state} · Salvar agora (Ctrl+S). O projeto também salva sozinho 2 s depois de cada mudança.`}
            aria-label={`Salvar · ${state}`}
            disabled={s.saving}
            onClick={() => void file.save()}
          >
            Salvar <span className="lbl">{state}</span>
          </button>
          <Menu label={<CaretDownIcon size={13} weight="bold" />} items={saveOptions} className="icon save-options" title="Salvar como, exportar ou mostrar na pasta" />
        </div>
      </div>
      <span className="sep" />
      <button
        className="ghost icon undo"
        disabled={!s.canUndo}
        title={s.undoLabel ? `Desfazer: ${s.undoLabel} (Ctrl+Z)` : 'Nada para desfazer (Ctrl+Z)'}
        aria-label={s.undoLabel ? `Desfazer: ${s.undoLabel}` : 'Desfazer'}
        onClick={() => s.undo()}
      >
        <ArrowUUpLeftIcon size={16} />
      </button>
      <button
        className="ghost icon undo"
        disabled={!s.canRedo}
        title={s.redoLabel ? `Refazer: ${s.redoLabel} (Ctrl+Y)` : 'Nada para refazer (Ctrl+Y)'}
        aria-label={s.redoLabel ? `Refazer: ${s.redoLabel}` : 'Refazer'}
        onClick={() => s.redo()}
      >
        <ArrowUUpRightIcon size={16} />
      </button>
      <span className="grow" />
      {/* tela estreita: as abas viram uma lista */}
      <select className="ws-pick" aria-label="Espaço de trabalho" title="Espaço de trabalho" value={prefs.workspace} onChange={(e) => prefs.useWorkspace(e.target.value)}>
        {Object.entries(WORKSPACES).map(([id, w]) => <option key={id} value={id}>{w.label}</option>)}
        {custom.map((c) => <option key={c} value={c}>★ {c}</option>)}
      </select>
      <div className="ws-tabs" role="group" aria-label="Espaços de trabalho" title="Espaços de trabalho">
        {Object.entries(WORKSPACES).map(([id, w]) => (
          <button key={id} aria-pressed={prefs.workspace === id} className={`ws-tab ${prefs.workspace === id ? 'on' : ''}`} title={w.hint} onClick={() => prefs.useWorkspace(id)}>
            {w.label}
          </button>
        ))}
        {custom.length > 0 && (
          <select className={`ws-custom ${prefs.custom[prefs.workspace] ? 'on' : ''}`} value={prefs.custom[prefs.workspace] ? prefs.workspace : ''} onChange={(e) => e.target.value && prefs.useWorkspace(e.target.value)}>
            <option value="">★ meus…</option>
            {custom.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        )}
      </div>
      <span className="grow" />
      <button
        className={`problems-badge ${total ? 'bad' : 'ok'}`}
        title="Abrir o painel Problemas"
        onClick={() => prefs.setLayout((l) => openPanel(l, 'problems'))}
      >
        {errorCount ? (
          <span className="pb err">
            <XCircleIcon size={15} weight="fill" /> {errorCount}
          </span>
        ) : null}
        {warnCount ? (
          <span className="pb warn">
            <WarningIcon size={15} weight="fill" /> {warnCount}
          </span>
        ) : null}
        {!total ? (
          <span className="pb ok">
            <CheckCircleIcon size={15} weight="fill" /> <span className="lbl">sem problemas</span>
          </span>
        ) : null}
      </button>
      {HAS_GENERATOR && (
        <button
          title="Gerar personagens, expressões, variações, cenários e itens com o ComfyUI"
          onClick={() => (prefs.popouts.generator ? focusPopout('generator') : prefs.setLayout((l) => openPanel(l, 'generator')))}
        >
          <SparkleIcon size={15} weight="fill" /> <span className="lbl">Gerar</span>
        </button>
      )}
      <button className="primary" title="Jogar o projeto em tela cheia" onClick={() => s.setPlayerOpen(true)}>
        <PlayIcon size={14} weight="fill" /> Jogar
      </button>
      {about && (
        <div className="dialog-backdrop" onMouseDown={(e) => e.target === e.currentTarget && setAbout(null)}>
          <div className="dialog about" role="dialog" aria-label={`Sobre o ${BRAND.name}`}>
            <FudeArt kind="sobre" size={150} lines />
            <h2 className="brand-title">{BRAND.name}</h2>
            <p className="muted">
              versão {about.version}{EDITION === 'lite' ? ' · edição sem gerador' : ''}
              {about.electron ? ` · Electron ${about.electron}` : ''}
            </p>
            {about.projectsDir && <p className="muted small">Projetos: {about.projectsDir}</p>}
            <div className="dialog-actions">
              <button className="primary" autoFocus onClick={() => setAbout(null)}>
                Fechar
              </button>
            </div>
          </div>
        </div>
      )}
    </header>
  );
}

const SHORTCUTS = `Atalhos
Espaço / Tab — adicionar node (no grafo)
Ctrl+K — buscar tudo: adicionar node, ir para um node, comandos
Ctrl+Z / Ctrl+Y (ou Ctrl+Shift+Z) — desfazer / refazer
Ctrl+C / Ctrl+X / Ctrl+V / Ctrl+D — copiar / recortar / colar / duplicar
Ctrl+A — selecionar tudo · Ctrl+G — emoldurar a seleção
Delete — apagar a seleção (nodes, fios e molduras)
Arrastar no vazio — selecionar (retângulo, ou laço com L) · Shift soma à seleção
Botão do meio ou direito arrastando — mover a vista
Ctrl+arrastar no vazio — faca: corta os fios que cruzar
Fio solto no vazio — busca só os nodes que encaixam
Alt+clique no fio, ou arrastar a ponta para o vazio — desligar
Node sem fios solto sobre um fio — insere no meio
Arrastar imagem ou som do computador para o grafo — cria o node
Ctrl+Espaço — maximizar / restaurar o painel sob o mouse
Arrastar uma aba — juntar a outras abas, dividir um painel ou soltar no meio para flutuar · Esc cancela
Clique direito na aba — as mesmas ações sem arrastar
Ctrl+S — salvar
Ctrl+Shift+S — salvar como e continuar na cópia
Ctrl+= / Ctrl+- / Ctrl+0 — escala da interface
Duplo-clique no fio — criar ponto de dobra (arraste para mover; duplo-clique ou botão direito remove)
Duplo-clique no título do node — recolher / expandir
F11 — tela cheia`;
