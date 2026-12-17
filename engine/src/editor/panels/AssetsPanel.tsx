import { memo, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore, type DragEvent, type KeyboardEvent } from 'react';
import { CaretDownIcon, CaretRightIcon, FileAudioIcon, FileVideoIcon, FolderIcon, FolderOpenIcon, WarningIcon } from '@phosphor-icons/react';
import { createFolder, deleteFolder, folderPaths, folderTree, moveAssets, moveFolder, renameFolder, type FolderNode } from '../../core/assetFolders';
import type { Asset, Project } from '../../core/types';
import { brokenImages } from '../../preview/imageGate';
import { useAssetDisk } from '../assetDisk';
import { askConfirm, askText, notify } from '../dialogs';
import { FudeEmpty } from '../fude';
import { contentProblem, fileProblem, fromInput, importFiles, readDropped, type ImportBatch } from '../importFiles';
import { useUi } from '../layout/uiStore';
import { useFound } from '../ProjectPanels';
import { useEditor } from '../store';
import { confirmRemove } from '../uses';

type Row = { key: string; name: string; parent: string; level: number } & (
  | { folder: FolderNode; expanded: boolean; asset?: never }
  | { asset: Asset; folder?: never }
);
type Filter = Asset['kind'] | '';
const folderKey = (path: string) => 'folder:' + path;
const assetKey = (id: string) => 'asset:' + id;
const parentOf = (path: string) => path.substring(0, path.lastIndexOf('/'));
const destination = (r?: Row) => r?.folder?.path ?? r?.parent ?? '';
const order = new Intl.Collator('pt-BR', { numeric: true, sensitivity: 'base' });
const dragType = 'application/x-fude-assets';
const ancestors = (path: string) => {
  const paths: string[] = [];
  for (let p = path; p; p = parentOf(p)) paths.push(p);
  return paths;
};

/** Lista visível em ordem de navegação. Buscar expande só os caminhos encontrados. */
export function assetRows(project: Project, open: Set<string>, search: string, kind: Filter) {
  const query = search.trim().toLowerCase();
  const filtering = !!(query || kind);
  const files = new Map<string, Asset[]>();
  for (const a of project.assets) {
    if (kind && a.kind !== kind) continue;
    const path = a.folder ?? '';
    if (query && !(path + '/' + a.name).toLowerCase().includes(query)) continue;
    if (!files.has(path)) files.set(path, []);
    files.get(path)!.push(a);
  }
  const rows: Row[] = [];
  function visit(node: FolderNode, level: number) {
    for (const folder of node.children.sort((a, b) => order.compare(a.name, b.name))) {
      const expanded = filtering || open.has(folder.path);
      const index = rows.length;
      rows.push({ key: folderKey(folder.path), name: folder.name, parent: node.path, level, folder, expanded });
      if (expanded) visit(folder, level + 1);
      if (filtering && rows.length === index + 1 && (kind || !folder.path.toLowerCase().includes(query))) rows.pop();
    }
    for (const asset of files.get(node.path)?.sort((a, b) => order.compare(a.name, b.name)) ?? []) {
      rows.push({ key: assetKey(asset.id), name: asset.name, parent: node.path, level, asset });
    }
  }
  visit(folderTree(project), 1);
  return rows;
}

/** Mover ou apagar uma pasta já leva os filhos, mesmo se Shift também os selecionou. */
export function outerRows(rows: Row[]) {
  const selected = new Set(rows.map(r => r.key));
  return rows.filter(r => !ancestors(r.parent).some(p => selected.has(folderKey(p))));
}

// Uma sessão sobrevive à troca de aba e à desmontagem do painel.
let remembered = { opens: -1, paths: new Set<string>() };

export const AssetsPanel = memo(function AssetsPanel() {
  const opens = useEditor(s => s.opens);
  return <Explorer key={opens} opens={opens} />;
});

function Explorer({ opens }: { opens: number }) {
  // Editar o grafo não precisa redesenhar centenas de miniaturas.
  const assets = useEditor(s => s.project!.assets);
  const folders = useEditor(s => s.project!.folders);
  const { projectName, project, store, commit, setStatus } = useEditor.getState();
  const current = () => useEditor.getState().opens === opens;
  const tree = useRef<HTMLDivElement>(null);
  const files = useRef<HTMLInputElement>(null);
  const directory = useRef<HTMLInputElement>(null);
  const prefix = useId();
  const [open, setOpen] = useState(() => remembered.opens === opens ? remembered.paths : new Set<string>());
  useEffect(() => { remembered = { opens, paths: open }; }, [opens, open]);
  const [search, setSearch] = useState('');
  const [kind, setKind] = useState<Filter>('');
  const [keys, setKeys] = useState<string[]>([]);
  const [cursor, setCursor] = useState('');
  const anchor = useRef('');
  const [moving, setMoving] = useState<Row[] | null>(null);
  const [hover, setHover] = useState<string | null>(null);
  const dragging = useRef<Row[]>([]);
  const [progress, setProgress] = useState('');
  const [skipped, setSkipped] = useState<ImportBatch['skipped']>([]);
  const [failed, setFailed] = useState(new Set<string>());
  const disk = useAssetDisk(s => s.ref === projectName ? s.files : null);
  const broken = useSyncExternalStore(brokenImages.subscribe, brokenImages.get);
  const url = (a: Asset) => store.assetUrl(projectName!, a);
  const lost = (a: Asset) => !!disk && !disk.has(a.file);
  const bad = (a: Asset) => lost(a) || broken.has(url(a)) || failed.has(url(a));
  const rows = useMemo(() => assetRows(project!, open, search, kind), [assets, folders, open, search, kind]);
  const selected = new Set(keys);
  const selection = rows.filter(r => selected.has(r.key));
  const active = Math.max(0, rows.findIndex(r => r.key === cursor));
  const single = selection.length === 1 ? selection[0] : undefined;
  const target = destination(single);
  const filtering = !!(search.trim() || kind);
  const clearFilters = () => { setSearch(''); setKind(''); };
  const expand = (path: string) => setOpen(prev => new Set([...prev, ...ancestors(path)]));
  const reset = (key = '') => {
    setKeys(key ? [key] : []);
    setCursor(key);
    anchor.current = key;
    setMoving(null);
  };
  const show = (key: string, path: string) => {
    clearFilters();
    expand(path);
    reset(key);
    tree.current?.focus();
  };
  const found = useFound(s => s.id);
  useEffect(() => {
    if (!found) return;
    const a = assets.find(a => a.id === found);
    if (!a) return;
    show(assetKey(a.id), a.folder ?? '');
    const timer = setTimeout(() => useFound.setState({ id: null }), 1600);
    return () => clearTimeout(timer);
  }, [found]);
  useEffect(() => {
    const el = tree.current;
    if (el && cursor) el.ownerDocument.getElementById(prefix + active)?.scrollIntoView({ block: 'nearest' });
  }, [cursor, active, prefix, found]);

  const select = (row: Row, ctrl = false, shift = false) => {
    setMoving(null);
    setCursor(row.key);
    const start = rows.findIndex(r => r.key === anchor.current);
    if (shift && start >= 0) {
      const end = rows.indexOf(row);
      setKeys(rows.slice(Math.min(start, end), Math.max(start, end) + 1).map(r => r.key));
    } else {
      anchor.current = row.key;
      setKeys(ctrl ? selected.has(row.key) ? keys.filter(k => k !== row.key) : [...keys, row.key] : [row.key]);
    }
  };

  function toggle(row: Row) {
    if (!row.folder) return;
    const path = row.folder.path;
    if (filtering) {
      clearFilters();
      expand(row.parent);
    }
    setOpen(prev => {
      const next = new Set(prev);
      if (row.expanded) next.delete(path);
      else next.add(path);
      return next;
    });
  }

  function edit(label: string, recipe: (p: Project) => void) {
    if (!current()) return false;
    try {
      commit(label, recipe);
      return true;
    } catch (e) {
      void notify((e as Error).message);
      return false;
    }
  }

  async function nameItem(parent: string, row?: Row) {
    const label = row ? 'Renomear' : 'Nova pasta';
    const name = (await askText(label, row?.name ?? 'Nova pasta'))?.trim();
    if (!name || name === row?.name) return;
    let path = '';
    if (edit(label, p => {
      if (row?.asset) {
        const a = p.assets.find(x => x.id === row.asset.id);
        if (a) a.name = name;
      } else path = row ? renameFolder(p, row.folder.path, name) : createFolder(p, parent, name);
    })) show(row?.asset ? row.key : folderKey(path), path || parent);
  }

  async function remove(items: Row[]) {
    const roots = outerRows(items);
    const folders = roots.flatMap(r => r.folder ? [r.folder.path] : []);
    const assets = roots.flatMap(r => r.asset ? [r.asset] : []);
    if (folders.length) {
      const what = folders.length === 1 ? `a pasta “${folders[0]}”` : `${folders.length} pastas`;
      if (!await askConfirm(`Apagar ${what}? Os arquivos e as subpastas sobem para a pasta de cima.`, 'Apagar', true)) return;
    }
    if (assets.length > 1 && !await askConfirm(`Remover ${assets.length} arquivos do projeto? Eles continuam no disco.`, 'Remover', true)) return;
    for (const a of assets) if (!current() || !await confirmRemove('asset', a.id, a.name)) return;
    const ids = new Set(assets.map(a => a.id));
    if (edit('Remover do projeto', p => {
      for (const path of folders) deleteFolder(p, path);
      if (ids.size) p.assets = p.assets.filter(a => !ids.has(a.id));
    })) reset();
  }

  function move(items: Row[], to: string) {
    const roots = outerRows(items).filter(r => r.parent !== to);
    if (!roots.length) return setMoving(null);
    const ids = roots.flatMap(r => r.asset ? [r.asset.id] : []);
    const moved: string[] = [];
    if (edit('Mover para outra pasta', p => {
      if (ids.length) moveAssets(p, ids, to);
      for (const row of roots) moved.push(row.folder ? folderKey(moveFolder(p, row.folder.path, to)) : row.key);
    })) {
      show(moved[0]!, to);
      setKeys(moved);
    }
  }

  function menu(x: number, y: number, row?: Row) {
    const items = row ? selected.has(row.key) ? selection : [row] : [];
    if (!row || !selected.has(row.key)) reset(row?.key);
    useUi.getState().openCtxMenu({ x, y, items: [
      { label: 'Nova pasta', onClick: () => void nameItem(destination(row)) },
      { label: 'Renomear', kbd: 'F2', disabled: items.length !== 1, onClick: () => void nameItem(row!.parent, row) },
      { label: 'Mover para…', disabled: !items.length, onClick: () => setMoving(items) },
      'sep',
      { label: 'Remover do projeto', kbd: 'Delete', danger: true, disabled: !items.length, onClick: () => void remove(items) },
    ] });
  }

  function keyDown(e: KeyboardEvent<HTMLDivElement>) {
    const row = rows[active];
    if (!row) return;
    let next: Row | undefined;
    switch (e.key) {
      case 'ArrowDown': next = rows[cursor ? active + 1 : 0]; break;
      case 'ArrowUp': next = rows[active - 1]; break;
      case 'Home': next = rows[0]; break;
      case 'End': next = rows.at(-1); break;
      case 'ArrowLeft':
        if (row.folder && row.expanded) toggle(row);
        else next = rows.find(r => r.key === folderKey(row.parent));
        break;
      case 'ArrowRight':
        if (row.folder && !row.expanded) toggle(row);
        else if (rows[active + 1]?.level === row.level + 1) next = rows[active + 1];
        break;
      case 'Enter':
        reset(row.key);
        if (row.folder) toggle(row);
        else tree.current?.ownerDocument.defaultView?.requestAnimationFrame(() => {
          tree.current?.ownerDocument.getElementById(prefix + 'name')?.focus();
        });
        break;
      case ' ': select(row, e.ctrlKey || e.metaKey, e.shiftKey); break;
      case 'F2': if (!e.repeat) void nameItem(row.parent, row); break;
      case 'Delete': if (!e.repeat && selection.length) void remove(selection); break;
      case 'Escape': reset(); break;
      case 'ContextMenu':
      case 'F10': {
        if (e.key === 'F10' && !e.shiftKey) return;
        const rect = e.currentTarget.ownerDocument.getElementById(prefix + active)!.getBoundingClientRect();
        menu(rect.left, rect.bottom, row);
        break;
      }
      default: return;
    }
    e.preventDefault();
    e.stopPropagation();
    if (next) select(next, false, e.shiftKey);
  }

  async function upload(input: ImportBatch | Promise<ImportBatch>, to: string) {
    setProgress('Lendo arquivos…');
    setSkipped([]);
    try {
      const batch = await input;
      if (!current()) return;
      let last = 0;
      const result = await importFiles(batch.items, to, {
        folders: batch.folders,
        onProgress: (done, total) => {
          const now = performance.now();
          if (done > 1 && done < total && now - last < 100) return;
          last = now;
          setProgress(`Importando ${done} de ${total}…`);
        },
      });
      if (!current()) return;
      const ignored = [...batch.skipped, ...result.skipped];
      setSkipped(ignored);
      setStatus(`Arquivos importados: ${result.added.length}. Ignorados: ${ignored.length}.`);
      const first = result.added[0];
      if (first) show(assetKey(first.id), first.folder ?? '');
      else if (batch.folders.length) { clearFilters(); expand(to); }
    } catch (e) {
      if (current()) void notify((e as Error).message);
    } finally {
      setProgress('');
    }
  }

  function pick(input: HTMLInputElement) {
    if (input.files?.length) void upload(fromInput(input.files), target);
    input.value = '';
  }

  function drag(e: DragEvent<HTMLDivElement>) {
    const internal = e.dataTransfer.types.includes(dragType);
    if (!internal && !e.dataTransfer.types.includes('Files')) return;
    e.preventDefault();
    e.stopPropagation();
    const to = (e.target as Element).closest<HTMLElement>('[data-dest]')?.dataset.dest ?? '';
    if (progress) {
      e.dataTransfer.dropEffect = 'none';
      return;
    }
    if (e.type === 'dragover') {
      e.dataTransfer.dropEffect = internal ? 'move' : 'copy';
      if (hover !== to) setHover(to);
    } else {
      setHover(null);
      if (internal) move(dragging.current, to);
      else void upload(readDropped(e.dataTransfer), to);
    }
  }

  return (
    <div className="panel files-panel" onDragOver={drag} onDrop={drag}
      onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setHover(null); }}
      onDragEnd={() => { dragging.current = []; setHover(null); }}>
      <input ref={files} type="file" multiple hidden accept=".png,.jpg,.jpeg,.gif,.webp,.mp3,.ogg,.wav,.webm,.mp4" onChange={e => pick(e.currentTarget)} />
      <input ref={directory} type="file" multiple hidden {...{ webkitdirectory: '' }} onChange={e => pick(e.currentTarget)} />
      <div className="row files-tools">
        <button disabled={!!progress} onClick={() => files.current?.click()} title={`Importar em ${target || 'Raiz'} · até 50 MB por arquivo`}>+ Importar arquivos</button>
        <button disabled={!!progress} onClick={() => directory.current?.click()} title={`Importar em ${target || 'Raiz'}`}>+ Importar pasta</button>
        <button onClick={() => void nameItem(target)} title={`Nova pasta em ${target || 'Raiz'}`}>+ Pasta</button>
      </div>
      <div className="row files-filter">
        <input type="search" aria-label="Buscar por nome" placeholder="Buscar por nome" value={search} onChange={e => { reset(); setSearch(e.target.value); }} />
        <select aria-label="Tipo de arquivo" value={kind} onChange={e => { reset(); setKind(e.target.value as Filter); }}>
          <option value="">Tudo</option><option value="image">Imagens</option><option value="audio">Áudio</option><option value="video">Vídeo</option>
        </select>
      </div>
      {progress && <small role="status">{progress}</small>}
      {!!skipped.length && <details className="files-skipped">
        <summary>Ignorados ({skipped.length})</summary>
        {skipped.map((s, i) => <div key={i}>{s.name} · {s.reason}</div>)}
      </details>}
      <button className={`files-root ghost ${hover === '' ? 'files-over' : ''}`} title="Voltar à raiz ou soltar arquivos aqui"
        onClick={() => { reset(); clearFilters(); }}
        onContextMenu={e => { e.preventDefault(); menu(e.clientX, e.clientY); }}>
        <span>Raiz</span>{target && <span className="files-name" title={target}>/ {target}</span>}<small>{assets.length}</small>
      </button>
      <div ref={tree} className="files-tree" role="tree" tabIndex={0} aria-label="Arquivos do projeto" aria-multiselectable
        aria-activedescendant={rows.length ? prefix + active : undefined} onKeyDown={keyDown}
        onClick={e => { if (e.target === e.currentTarget) reset(); }}
        onContextMenu={e => { e.preventDefault(); menu(e.clientX, e.clientY); }}>
        {!assets.length && !folders?.length ? (
          <FudeEmpty kind="vazio-arquivos">
            <b>Nenhum arquivo no projeto</b>
            <span>Arraste imagens, sons ou pastas para cá.</span>
          </FudeEmpty>
        ) : !rows.length && <small className="hint">Nenhum resultado.</small>}
        {rows.map((r, index) => {
          const a = r.asset;
          const missing = a && bad(a);
          const Folder = r.folder && r.expanded ? FolderOpenIcon : FolderIcon;
          const Arrow = r.folder && r.expanded ? CaretDownIcon : CaretRightIcon;
          return (
            <div key={r.key} id={prefix + index} role="treeitem" aria-level={r.level} aria-selected={selected.has(r.key)}
              aria-expanded={r.folder ? r.expanded : undefined} data-dest={destination(r)} title={r.name}
              className={`files-item${r.folder?.path === hover ? ' files-over' : ''}${a && a.id === found ? ' found' : ''}${active === index ? ' cursor' : ''}`}
              style={{ paddingInlineStart: `calc(3px + ${r.level - 1} * min(12px, 4cqi))` }}
              draggable onDragStart={e => {
                dragging.current = selected.has(r.key) ? selection : [r];
                if (!selected.has(r.key)) reset(r.key);
                e.dataTransfer.setData(dragType, 'move');
                e.dataTransfer.effectAllowed = 'move';
              }}
              onClick={e => {
                tree.current?.focus();
                select(r, e.ctrlKey || e.metaKey, e.shiftKey);
                if (r.folder && !(e.ctrlKey || e.metaKey || e.shiftKey)) toggle(r);
              }}
              onDoubleClick={() => void nameItem(r.parent, r)}
              onContextMenu={e => {
                e.preventDefault();
                e.stopPropagation();
                tree.current?.focus();
                menu(e.clientX, e.clientY, r);
              }}>
              {!a ? <><Arrow size={12} /><Folder weight="duotone" size={18} /></>
                : missing ? <WarningIcon size={18} className="warn" aria-label="Arquivo indisponível" />
                : a.kind === 'image' ? <img loading="lazy" decoding="async" draggable={false} src={url(a)} alt=""
                    onError={() => setFailed(prev => new Set(prev).add(url(a)))} />
                : a.kind === 'audio' ? <FileAudioIcon size={18} aria-label="Áudio" /> : <FileVideoIcon size={18} aria-label="Vídeo" />}
              <span className="files-name">{r.name}</span>
              {r.folder && <small>{r.folder.count}</small>}
            </div>
          );
        })}
      </div>
      {moving ? (
        <form className="row files-move" onSubmit={e => {
          e.preventDefault();
          move(moving, e.currentTarget.querySelector('select')!.value);
        }} onKeyDown={e => { if (e.key === 'Escape') setMoving(null); }}>
          <select aria-label="Mover para" autoFocus>
            <option value="">Raiz</option>
            {folderPaths(project!).map(path => <option key={path}>{path}</option>)}
          </select>
          <button className="primary">Mover</button>
          <button type="button" onClick={() => setMoving(null)}>Cancelar</button>
        </form>
      ) : selection.length > 0 && (
        <div className="row files-actions">
          {selection.length > 1 && <small>{selection.length} selecionados</small>}
          {single?.folder && <button onClick={() => void nameItem(single.parent, single)}>Renomear</button>}
          <button onClick={() => setMoving(selection)}>Mover para…</button>
          {!single?.asset && <button className="danger" onClick={() => void remove(selection)}>Remover</button>}
        </div>
      )}
      {single?.asset && !moving && <AssetDetails key={single.asset.id} asset={single.asset} lost={lost(single.asset)} bad={bad(single.asset)}
        nameId={prefix + 'name'} remove={() => void remove(selection)}
        onRename={() => { if (search) { clearFilters(); expand(target); } }} />}
    </div>
  );
}

const KIND_NAME: Record<Asset['kind'], string> = { image: 'uma imagem', audio: 'um áudio', video: 'um vídeo' };
const KIND_ACCEPT: Record<Asset['kind'], string> = { image: 'image/*', audio: 'audio/*', video: 'video/mp4,video/webm' };

function AssetDetails({ asset: a, nameId, lost, bad, remove, onRename }: {
  asset: Asset; nameId: string; lost: boolean; bad: boolean; remove: () => void; onRename: () => void;
}) {
  const { projectName, opens, store, commit, setStatus } = useEditor.getState();
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  function update(label: string, apply: (asset: Asset) => void) {
    if (useEditor.getState().opens !== opens) return;
    commit(label, p => {
      const asset = p.assets.find(x => x.id === a.id);
      if (asset) apply(asset);
    }, { group: a.id + label });
  }

  async function replace(file?: File) {
    if (!file || !projectName) return;
    const reason = fileProblem(file) ?? await contentProblem(file).catch(() => 'Não foi possível ler.');
    if (reason) return setStatus(reason);
    setBusy(true);
    try {
      const r = await store.uploadAsset(projectName, file);
      if (useEditor.getState().opens !== opens) return;
      if (r.kind !== a.kind) return setStatus(`"${file.name}" não é ${KIND_NAME[a.kind]}.`);
      update('Substituir arquivo', x => { x.file = r.file; });
    } catch (e) {
      if (useEditor.getState().opens === opens) setStatus(`Falha ao enviar ${file.name}: ${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={'card row asset' + (bad ? ' missing' : '')}>
      <input type="text" id={nameId} aria-label={`Nome do arquivo ${a.name}`} value={a.name}
        onChange={e => { onRename(); update('Renomear arquivo', x => { x.name = e.target.value; }); }} />
      <button className="icon danger" title="Remover do projeto (o arquivo fica na pasta)" aria-label="Remover do projeto" onClick={remove}>✕</button>
      {a.kind === 'image' && (
        <input type="text" className="asset-alt" aria-label={`Descrição de ${a.name}`} placeholder="Descrição da imagem"
          title="O leitor de tela lê a descrição. Se ficar vazia, usa nome e expressão para personagens e fica em silêncio para fundos."
          value={a.alt ?? ''} onChange={e => update('Descrição da imagem', x => {
            if (e.target.value) x.alt = e.target.value;
            else delete x.alt;
          })} />
      )}
      {bad && (
        <div className="asset-lost">
          <span>{lost ? 'Não está mais na pasta.' : 'Não abriu.'}</span>
          <input ref={input} type="file" hidden accept={KIND_ACCEPT[a.kind]} onChange={e => { void replace(e.target.files?.[0]); e.target.value = ''; }} />
          <button disabled={busy} title="Escolher outro arquivo. Os nodes que usam este continuam ligados." onClick={() => input.current?.click()}>
            {busy ? 'Enviando…' : 'Substituir arquivo'}
          </button>
        </div>
      )}
    </div>
  );
}
