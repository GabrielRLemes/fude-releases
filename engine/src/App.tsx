// Editor: barra de cima, workbench de 6 areas com divisorias, barra de status; modo jogador em tela cheia.

import { ReactFlowProvider } from '@xyflow/react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createDemoProject, createEmptyProject } from './core/demo';
import { refKey } from './core/types';
import { assetIssues } from './core/assets';
import { validateProject } from './core/validate';
import { useBrokenIssues, useWatchAssets } from './editor/assetDisk';
import { desktop } from './desktopApi';
import { BootError } from './editor/BootError';
import { askConfirm, askText, DialogHost, notify } from './editor/dialogs';
import { BootScreen } from './editor/fude';
import { TopBar, type FileActions } from './editor/layout/TopBar';
import { ConflictScreen, RecoverScreen, StartScreen } from './editor/StartScreen';
import type { ProjectEntry, Version } from './editor/projectStore';
import { useStory } from './editor/translate/lang';
import { BRAND } from './brand';
import { WorkbenchCtx } from './editor/layout/panels';
import { Workbench } from './editor/layout/Workbench';
import { receiveLayout, shareLayout, usePrefs, UI_SCALE } from './editor/prefs';
import { QuickAddHost } from './editor/QuickAdd';
import { ContextMenuHost } from './editor/ContextMenu';
import { PopoutHost } from './editor/layout/PopoutHost';
import { useModal, useUi } from './editor/layout/uiStore';
import { useEditShortcuts } from './editor/commands';
import { activeGraph, useEditor } from './editor/store';
import { Player } from './player/Player';
import { saveTrail } from './editor/saveTrail';

const RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;
/** nome de projeto que vira nome de pasta/arquivo no Windows; o main valida de novo */
function badName(n: string): string | null {
  if (n.length > 64) return 'Nome longo demais (máximo 64 caracteres).';
  if (/[<>:"/\\|?*\u0000-\u001f]/.test(n)) return 'O nome não pode ter < > : " / \\ | ? *';
  if (/[. ]$/.test(n)) return 'O nome não pode terminar com ponto ou espaço.';
  if (RESERVED.test(n.replace(/\..*$/, ''))) return 'Esse nome é reservado pelo Windows.';
  return null;
}

/** espera um salvamento em andamento terminar (saveNow nao espera: ele sai cedo se ja esta salvando) */
const savedIdle = () =>
  new Promise<void>((resolve) => {
    if (!useEditor.getState().saving) return resolve();
    const off = useEditor.subscribe((st) => {
      if (st.saving) return;
      off();
      resolve();
    });
  });

const COPYING = 'Salvando uma cópia do projeto…';

function SavingCopy() {
  const dialog = useRef<HTMLDialogElement>(null);
  useModal(true);
  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  return <dialog ref={dialog} className="dialog saving-copy" onCancel={e => e.preventDefault()} aria-label={COPYING}>
    <span role="status">{COPYING}</span>
  </dialog>;
}

export function App() {
  const s = useEditor();
  const { project, projectName, store } = s;
  const [entries, setEntries] = useState<ProjectEntry[]>([]);
  const [booted, setBooted] = useState(false);
  const [home, setHome] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const copying = useRef(false);
  const leaving = useRef(false);
  const [recover, setRecover] = useState<{ ref: string; title: string; hasBak: boolean; hasLegacy: boolean; hasPackage: boolean } | null>(null);
  const [conflict, setConflict] = useState<{ ref: string; title: string; mine: Version; file: Version } | null>(null);
  const [bootError, setBootError] = useState('');
  const [bootTry, setBootTry] = useState(0);
  const prefs = usePrefs();

  const refresh = useCallback(async () => {
    const l = await store.list();
    setEntries(l);
    return l;
  }, [store]);

  /** salva o projeto aberto antes de trocar; false = nao deu, fica onde esta */
  const leaveCurrent = async () => {
    if (leaving.current || copying.current) return false;
    leaving.current = true;
    try {
      return await flushCurrent();
    } finally {
      leaving.current = false;
    }
  };
  const flushCurrent = async () => {
    await savedIdle();
    if (useEditor.getState().dirty) await useEditor.getState().saveNow();
    await savedIdle();
    const after = useEditor.getState();
    if (after.dirty || after.saving) {
      void notify('O projeto atual não foi salvo, então ele continua aberto. Tente salvar (Ctrl+S) e repita.');
      return false;
    }
    if (after.projectName) {
      // o trabalho já está salvo; o .feng da pasta é a cópia para levar, então uma falha aqui não prende ninguém
      await store.pack(after.projectName, shareLayout()).catch((e: Error) => after.setStatus(`Projeto salvo. O arquivo .${BRAND.projectExt} não foi atualizado: ${e.message}`));
    }
    return true;
  };

  /** Ctrl+S e Arquivo › Salvar: grava e deixa o .feng da pasta em dia */
  const saveAll = async () => {
    if (copying.current) return;
    await useEditor.getState().saveNow();
    await savedIdle();
    const st = useEditor.getState();
    if (copying.current || !st.projectName || st.dirty || st.saving) return;
    try {
      await store.pack(st.projectName, shareLayout());
    } catch (e) {
      st.setStatus(`Projeto salvo. O arquivo .${BRAND.projectExt} não foi atualizado: ${(e as Error).message}`);
    }
  };

  // Não usa leaveCurrent/open: ambos gravariam o rascunho na pasta original.
  const saveAs = async () => {
    if (copying.current || leaving.current || busy || home || !store.desktop || recover || conflict || useUi.getState().modals) return;
    copying.current = true;
    setBusy(COPYING);
    try {
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
      await savedIdle();
      const current = useEditor.getState();
      if (!current.projectName || !current.project) return;
      const ref = await store.saveAs(current.projectName, structuredClone(current.project), shareLayout());
      if (!ref) return;
      const copy = await store.load(ref);
      if (!copy || !('project' in copy)) throw new Error('Não foi possível abrir a cópia.');
      // Uma importação já em andamento pode ter terminado enquanto o diálogo estava aberto.
      const now = useEditor.getState();
      if (now.opens !== current.opens || now.project !== current.project) {
        void notify('A cópia foi criada, mas o projeto mudou durante o salvamento. Suas alterações continuam no projeto aberto.');
        return;
      }
      now.openProject(ref, copy.project);
      now.setStatus(`Você está editando “${copy.project.meta.title}”.`);
    } catch (e) {
      void notify(`O original continua aberto. ${(e as Error).message}`);
    } finally {
      copying.current = false;
      setBusy(null);
      void refresh();
    }
  };

  const titleOf = (ref: string) => entries.find((e) => e.ref === ref)?.title ?? 'Projeto';

  useEffect(() => desktop.onUpdateRequest(async () => {
    if (!booted || busy || recover || conflict) return false;
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    return leaveCurrent();
  }), [booted, busy, recover, conflict]);

  const open = async (ref: string) => {
    if (copying.current) return;
    if (ref === useEditor.getState().projectName) return void setHome(false);
    if (!(await leaveCurrent())) return;
    setBusy('Abrindo o projeto…');
    try {
      const r = await store.load(ref);
      if (!r) {
        void notify('Projeto não encontrado. Ele foi movido ou apagado?');
        void refresh();
        return;
      }
      // o editor segue editavel durante o load: nada (nem a recuperacao) pode passar por cima de mudanca nova
      const ed = useEditor.getState();
      if (ed.dirty || ed.saving) {
        void notify('O projeto mudou durante a abertura. Salve e abra de novo.');
        return;
      }
      if ('corrupt' in r) return void setRecover({ ref, title: titleOf(ref), hasBak: r.hasBak, hasLegacy: r.hasLegacy, hasPackage: r.hasPackage });
      if ('conflict' in r) return void setConflict({ ref, title: titleOf(ref), mine: r.mine, file: r.file });
      ed.openProject(ref, r.project);
      ed.setStatus(r.migrated
        ? `Projeto convertido para .${BRAND.projectExt}. O project.json antigo ficou intacto, como cópia.`
        : `Projeto "${r.project.meta.title}" aberto.`);
      setHome(false);
      void refresh();
      const use = r.editor && receiveLayout(r.editor, r.project.meta.title);
      if (use) {
        void askConfirm(`“${r.project.meta.title}” trouxe a arrumação de painéis de quem fez o projeto. Quer usar? Ela vira um espaço de trabalho novo, e os seus continuam como estão.`, 'Usar', false, 'Manter a minha')
          .then((yes) => { if (yes) use(); });
      }
    } catch (e) {
      void notify(`Erro ao abrir: ${(e as Error).message}`);
    } finally {
      setBusy(null);
    }
  };
  const saveRef = useRef(saveAll);
  saveRef.current = saveAll;
  const saveAsRef = useRef(saveAs);
  saveAsRef.current = saveAs;
  const openRef = useRef(open);
  openRef.current = open;

  // inicio: lista os projetos; na primeira vez cria o demo na pasta padrao
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        let list = await store.list();
        if (cancelled) return;
        if (!list.length) {
          // a pasta demo pode existir oculta (tirada da lista); nesse caso so segue com a lista vazia
          await store.create('demo', createDemoProject(), 'default').catch(() => null);
          if (cancelled) return;
          list = await store.list();
        }
        if (cancelled) return;
        setEntries(list);
        setBooted(true);
      } catch (e) {
        if (!cancelled) setBootError((e as Error).message);
      }
    })();
    return () => { cancelled = true; };
  }, [store, bootTry]);

  // duplo clique num .feng / segunda instancia: abre direto
  useEffect(() => (booted ? store.onOpenRequest((ref) => openRef.current(ref)) : undefined), [booted, store]);

  // preferencias -> raiz do documento (densidade, formato dos nodes, cor de destaque, movimento)
  useEffect(() => {
    const r = document.documentElement;
    r.dataset.density = prefs.density;
    r.dataset.nodeShape = prefs.nodeShape;
    r.dataset.reducedMotion = String(prefs.reducedMotion);
    r.style.setProperty('--t3-accent', prefs.accent);
  }, [prefs.density, prefs.nodeShape, prefs.reducedMotion, prefs.accent]);

  // escala da interface = zoom da janela; o jogo roda sempre a 100%
  useEffect(() => {
    void desktop.setZoom(s.playerOpen ? 1 : prefs.uiScale);
  }, [prefs.uiScale, s.playerOpen]);
  useEffect(
    () =>
      desktop.onScaleStep((dir) => {
        if (useEditor.getState().playerOpen) return;
        const st = usePrefs.getState();
        const v = dir === 0 ? 1 : st.uiScale + dir * UI_SCALE.step;
        st.set({ uiScale: Math.round(Math.min(UI_SCALE.max, Math.max(UI_SCALE.min, v)) * 100) / 100 });
      }),
    [],
  );

  // troca de espaco de trabalho vira a pagina (identidade flipbook)
  const firstWs = useRef(true);
  useEffect(() => {
    if (firstWs.current) return void (firstWs.current = false);
    const el = document.querySelector('.workbench');
    if (!el || usePrefs.getState().reducedMotion) return;
    el.classList.remove('ws-flip');
    void (el as HTMLElement).offsetWidth;
    el.classList.add('ws-flip');
    const t = window.setTimeout(() => el.classList.remove('ws-flip'), 420);
    return () => window.clearTimeout(t);
  }, [prefs.workspace]);

  useEffect(() => {
    if (usePrefs.getState().repaired) useEditor.getState().setStatus('Preferências da interface estavam corrompidas e voltaram ao padrão.');
  }, []);

  // autosave em disco (~2s depois da ultima mudanca)
  useEffect(() => {
    if (!s.dirty || busy === COPYING) return;
    const t = window.setTimeout(() => {
      if (!copying.current) void useEditor.getState().saveNow();
    }, 2000);
    return () => window.clearTimeout(t);
  }, [s.dirty, s.changes, busy === COPYING]);

  useEffect(() => {
    const preventNavigation = (e: DragEvent) => {
      if (e.dataTransfer?.types.includes('Files')) e.preventDefault();
    };
    window.addEventListener('dragover', preventNavigation);
    window.addEventListener('drop', preventNavigation);
    return () => {
      window.removeEventListener('dragover', preventNavigation);
      window.removeEventListener('drop', preventNavigation);
    };
  }, []);

  useEditShortcuts();

  // Ctrl+S
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        if (e.repeat || useEditor.getState().playerOpen || copying.current) return;
        if (e.shiftKey) void saveAsRef.current();
        else void saveRef.current();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // salva antes de fechar a aba, se possivel
  useEffect(() => {
    const onUnload = (e: BeforeUnloadEvent) => {
      const st = useEditor.getState();
      if (copying.current) return e.preventDefault();
      if (!st.dirty && !st.saving) return;
      e.preventDefault();
      void st.saveNow(); // ja comeca a salvar: se o usuario cancelar o fechamento, o disco fica em dia
    };
    window.addEventListener('beforeunload', onUnload);
    return () => window.removeEventListener('beforeunload', onUnload);
  }, []);

  const files = useWatchAssets(project, projectName, store);
  const broken = useBrokenIssues(project, projectName, store);
  const story = useStory(project);
  const issues = useMemo(() => (story ? [...validateProject(story), ...assetIssues(story, files), ...broken] : []), [story, files, broken]);
  const issuesByNode = useMemo(() => {
    const m = new Map<string, number>();
    for (const i of issues) if (i.ref) m.set(refKey(i.ref), (m.get(refKey(i.ref)) ?? 0) + 1);
    return m;
  }, [issues]);
  const errorCount = issues.filter((i) => i.severity === 'error').length;
  const ctx = useMemo(() => ({ issues, issuesByNode }), [issues, issuesByNode]);

  const assetUrl = useCallback(
    (id: string | null | undefined) => {
      if (!id || !project || !projectName) return null;
      const a = project.assets.find((x) => x.id === id);
      return a ? store.assetUrl(projectName, a) : null;
    },
    [project, projectName, store],
  );

  const run = async (label: string, fn: () => Promise<string | null | void>) => {
    setBusy(label);
    let ref: string | null | void = null;
    try {
      ref = await fn();
    } catch (e) {
      void notify(`Erro: ${(e as Error).message}`);
    } finally {
      setBusy(null);
    }
    if (ref) await open(ref);
    else void refresh();
  };

  const file: FileActions = {
    entries,
    save: saveAll,
    saveAs,
    goHome: () => {
      setHome(true);
      void refresh();
    },
    newProject: async (where = 'default') => {
      const name = (await askText('Nome do projeto:', 'Meu VN'))?.trim();
      if (!name) return;
      const bad = badName(name);
      if (bad) return void notify(bad);
      if (!(await leaveCurrent())) return;
      await run('Criando o projeto…', () => store.create(name, createEmptyProject(name), where));
    },
    openFile: async () => {
      if (!(await leaveCurrent())) return;
      await run('Abrindo…', () => store.openFile());
    },
    open: (ref) => void open(ref),
    duplicate: async () => {
      const cur = useEditor.getState();
      if (!cur.projectName || !cur.project) return;
      const name = (await askText('Nome da cópia:', `${cur.project.meta.title} (cópia)`))?.trim();
      if (!name) return;
      const bad = badName(name);
      if (bad) return void notify(bad);
      if (!(await leaveCurrent())) return;
      await run('Duplicando…', () => store.duplicate(cur.projectName!, name));
    },
    exportPackage: async (format) => {
      const ref = useEditor.getState().projectName;
      if (!ref || !(await leaveCurrent())) return;
      setBusy('Preparando o arquivo…');
      try {
        const done = await store.exportPackage(ref, shareLayout(), format);
        if (done) {
          const size = (done.size / 1048576).toFixed(1).replace('.', ',');
          useEditor.getState().setStatus(`Projeto completo em ${done.file} (${size} MB).`);
          if (done.missing) void notify(`O arquivo foi criado, mas ${done.missing === 1 ? '1 imagem, som ou vídeo não estava' : `${done.missing} imagens, sons ou vídeos não estavam`} na pasta do projeto. Veja a aba Problemas.`);
        }
      } catch (e) {
        void notify(`Não deu para criar o arquivo: ${(e as Error).message}`);
      } finally {
        setBusy(null);
      }
    },
    reveal: (ref) => void store.reveal(ref ?? useEditor.getState().projectName ?? '').catch((e: Error) => notify(e.message)),
  };

  if (bootError)
    return (
      <BootError
        message={bootError}
        onRetry={() => {
          setBootError('');
          setBootTry((n) => n + 1);
        }}
      />
    );
  if (!booted) return <BootScreen />;
  if (recover)
    return (
      <>
        <RecoverScreen
          title={recover.title}
          hasBak={recover.hasBak}
          hasLegacy={recover.hasLegacy}
          hasPackage={recover.hasPackage}
          isDesktop={store.desktop}
          onReveal={() => file.reveal(recover.ref)}
          onCancel={() => setRecover(null)}
          busy={!!busy}
          onPick={async (from) => {
            if (busy) return;
            if (!(await leaveCurrent())) return;
            setBusy('Recuperando…');
            try {
              const p = await store.recover(recover.ref, from);
              const st = useEditor.getState();
              if (st.dirty || st.saving) throw new Error('o projeto aberto mudou durante a recuperação; salve e tente de novo.');
              useEditor.getState().openProject(recover.ref, p);
              useEditor.getState().setStatus('Projeto recuperado. O arquivo danificado foi guardado ao lado.');
              setRecover(null);
              setHome(false);
              void refresh();
            } catch (e) {
              void notify(`Não deu para recuperar: ${(e as Error).message}`);
            } finally {
              setBusy(null);
            }
          }}
        />
        <DialogHost />
      </>
    );
  if (conflict)
    return (
      <>
        <ConflictScreen
          {...conflict}
          busy={!!busy}
          onCancel={() => setConflict(null)}
          onPick={async (keep) => {
            if (busy || !(await leaveCurrent())) return;
            setBusy('Guardando as duas versões…');
            let ref = '';
            try {
              ref = await store.resolve(conflict.ref, keep);
              setConflict(null);
            } catch (e) {
              void notify(`Nada foi mudado: ${(e as Error).message}`);
            } finally {
              setBusy(null);
            }
            if (ref) await open(ref);
          }}
        />
        <DialogHost />
      </>
    );
  if (home || !project)
    return (
      <>
        <StartScreen
          entries={entries}
          current={project ? projectName : null}
          currentTitle={project?.meta.title}
          isDesktop={store.desktop}
          busy={busy}
          onOpen={(ref) => void open(ref)}
          onNew={(w) => void file.newProject(w)}
          onOpenFile={() => void file.openFile()}
          onReveal={(ref) => file.reveal(ref)}
          onForget={(ref) => void store.forget(ref).then(refresh)}
          onBack={project ? () => setHome(false) : undefined}
        />
        <DialogHost />
      </>
    );

  const graph = activeGraph(s);

  return (
    <ReactFlowProvider>
      <WorkbenchCtx.Provider value={ctx}>
        <div className="app" inert={busy === COPYING}>
          <TopBar
            file={file}
            errorCount={errorCount}
            warnCount={issues.length - errorCount}
          />
          <Workbench />
          <footer className="statusbar">
            <span className="msg">{s.status}</span>
            {graph && (
              <span className="stat">
                {graph.kind === 'system' ? '⚙ ' : ''}
                {graph.name} · {graph.nodes.length} nodes
              </span>
            )}
            <span className="stat" title="Escala da interface (Ctrl+= / Ctrl+- / Ctrl+0)">
              {Math.round(prefs.uiScale * 100)}%
            </span>
          </footer>
        </div>
        <QuickAddHost />
        <ContextMenuHost />
        <PopoutHost />
        {busy === COPYING && <SavingCopy />}
      </WorkbenchCtx.Provider>
      {s.playerOpen && <Player project={project} assetUrl={assetUrl} onClose={() => s.setPlayerOpen(false)} onSaveTrail={(state) => saveTrail(project, state)} />}
      <DialogHost />
    </ReactFlowProvider>
  );
}
