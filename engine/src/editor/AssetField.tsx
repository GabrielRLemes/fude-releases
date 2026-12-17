// Escolher ou trazer um arquivo no proprio lugar em que ele e usado (inspetor e Personagens):
// lista por pasta, miniatura, botao Importar e soltar do computador em cima.

import { useContext, createContext, useRef, useState, type ReactNode } from 'react';
import { normalizeFolder, normalizeFolderName } from '../core/assetFolders';
import { findNode } from '../core/graph';
import type { Asset, AssetKind, GNode, GraphRef, Project } from '../core/types';
import { applyCharacterImages } from './characterImages';
import { FOLDERS, importFiles, suggestedName } from './importFiles';
import { useEditor } from './store';

/** node aberto no inspetor: a importacao e a escolha entram no mesmo desfazer */
export const NodeSource = createContext<GraphRef | null>(null);

type Data = Record<string, unknown>;
const ACCEPT: Record<AssetKind, string> = { image: '.png,.jpg,.jpeg,.webp,.gif', audio: '.mp3,.ogg,.wav', video: '.mp4,.webm' };
const ONE: Record<AssetKind, string> = { image: 'uma imagem', audio: 'um áudio', video: 'um vídeo' };
const isKind = (file: File, kind: AssetKind) => ACCEPT[kind].split(',').some((ext) => file.name.toLowerCase().endsWith(ext));

/** opcoes de um <select>, com as pastas do painel Arquivos como grupos */
export function AssetOptions({ project, kind }: { project: Project; kind?: AssetKind }) {
  const groups = new Map<string, Asset[]>([['', []]]);
  for (const a of project.assets) {
    if (kind && a.kind !== kind) continue;
    const folder = normalizeFolder(a.folder);
    groups.set(folder, [...(groups.get(folder) ?? []), a]);
  }
  const option = (a: Asset) => <option key={a.id} value={a.id}>{a.name}</option>;
  return (
    <>
      {[...groups].sort(([a], [b]) => a.localeCompare(b, 'pt')).map(([folder, list]) =>
        folder ? <optgroup key={folder} label={folder.replaceAll('/', ' › ')}>{list.map(option)}</optgroup> : list.map(option))}
    </>
  );
}

/** Area que aceita arquivos soltos e mostra o botao Importar. `onCommit` roda no mesmo passo de desfazer. */
export function ImportHere({ kind, folder, multiple = false, label = 'Importar…', title, target, onCommit, children }: {
  kind: AssetKind;
  folder: (files: File[]) => string;
  multiple?: boolean;
  label?: ReactNode;
  title: string;
  /** Lugar que vai receber o arquivo: nulo se ele sumiu. Se mudar durante o envio, o arquivo entra no projeto, mas nada é trocado. */
  target?: (project: Project) => unknown[] | null;
  onCommit: (project: Project, added: Asset[]) => void;
  children?: ReactNode;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [over, setOver] = useState(false);
  const send = async (list: File[]) => {
    const { setStatus } = useEditor.getState();
    const right = list.filter((f) => isKind(f, kind));
    const files = multiple ? right : right.slice(0, 1);
    if (!files.length) return void (list.length && setStatus(`"${list[0]!.name}" não é ${ONE[kind]}.`));
    setBusy(true);
    const look = (p: Project) => JSON.stringify(target ? target(p) : []);
    const before = look(useEditor.getState().project!);
    let applied = true;
    try {
      const { added, skipped } = await importFiles(files.map((file) => ({ file })), folder(files), {
        onCommit: (p, done) => {
          if (!done.length) return;
          const now = look(p);
          applied = now !== 'null' && now === before;
          if (applied) onCommit(p, done);
        },
      });
      setStatus(skipped.length ? `${skipped[0]!.name}: ${skipped[0]!.reason}`
        : `Importado para ${added[0]?.folder ?? 'Arquivos'}.${applied ? '' : ' O campo mudou durante o envio, então nada foi trocado nele.'}`);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div
      className={`import-here ${over ? 'over' : ''}`}
      onDragOver={(e) => {
        if (![...e.dataTransfer.types].includes('Files')) return;
        e.preventDefault();
        e.stopPropagation();
        e.dataTransfer.dropEffect = 'copy';
        setOver(true);
      }}
      onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false); }}
      onDrop={(e) => {
        setOver(false);
        if (!e.dataTransfer.files.length) return;
        e.preventDefault();
        e.stopPropagation();
        if (!busy) void send([...e.dataTransfer.files]);
      }}
    >
      {children}
      <input ref={input} type="file" hidden multiple={multiple} accept={ACCEPT[kind]} onChange={(e) => { void send([...(e.target.files ?? [])]); e.target.value = ''; }} />
      <button type="button" className="import-btn" disabled={busy} title={title} aria-label={typeof label === 'string' ? undefined : title} onClick={() => input.current?.click()}>{busy ? 'Enviando…' : label}</button>
    </div>
  );
}

export function AssetThumb({ id }: { id: unknown }) {
  const asset = useEditor((s) => s.project?.assets.find((a) => a.id === id));
  const name = useEditor((s) => s.projectName);
  const store = useEditor((s) => s.store);
  const url = asset?.kind === 'image' && name ? store.assetUrl(name, asset) : null;
  return <span className="asset-thumb" aria-hidden="true">{url && <img key={url} src={url} alt="" loading="lazy" onError={(e) => { e.currentTarget.hidden = true; }} />}</span>;
}

/** pasta em que o arquivo cai sozinho, pelo uso que o node faz dele */
function folderFor(node: GNode | undefined, mask: boolean): string {
  if (node?.type === 'playAudio') return node.data.channel === 'sfx' ? FOLDERS.sfx : node.data.channel === 'voice' ? FOLDERS.voice : FOLDERS.music;
  return mask || node?.type === 'sceneMask' ? FOLDERS.masks : FOLDERS.backgrounds;
}

export function AssetField({ project, value, kind = 'image', empty, label, mask = false, onChange, read, write }: {
  project: Project;
  value: unknown;
  kind?: AssetKind;
  empty: string;
  label?: string;
  /** desenho de transicao ou de mascara */
  mask?: boolean;
  onChange: (id: string | null) => void;
  read: (data: Data) => unknown;
  /** grava o arquivo novo nos dados do node, dentro do passo da importacao */
  write: (data: Data, id: string) => void;
}) {
  const source = useContext(NodeSource);
  const at = (p: Project) => (source ? findNode(p, source)?.node : undefined);
  return (
    <ImportHere
      kind={kind}
      folder={() => folderFor(at(useEditor.getState().project!), mask)}
      title={`Trazer ${ONE[kind]} do computador. Também dá para soltar o arquivo aqui.`}
      target={(p) => { const node = at(p); return node ? [read(node.data)] : null; }}
      onCommit={(p, added) => write(at(p)!.data, added[0]!.id)}
    >
      {kind === 'image' && <AssetThumb id={value} />}
      <select aria-label={label} value={String(value ?? '')} onChange={(e) => onChange(e.target.value || null)}>
        <option value="">{empty}</option>
        <AssetOptions project={project} kind={kind} />
      </select>
    </ImportHere>
  );
}

/** Nodes com personagem: a imagem vira expressao dele, ou um personagem novo se nenhum foi escolhido. */
export function CharacterImport({ data }: { data: Data }) {
  const source = useContext(NodeSource);
  const project = useEditor((s) => s.project)!;
  if (!source) return null;
  const ch = project.characters.find((c) => c.id === data.characterId);
  const shown = ch?.expressions.find((e) => e.id === (data.expressionId || ch.defaultExpressionId));
  return (
    <ImportHere
      kind="image"
      multiple
      folder={(files) => `${FOLDERS.characters}/${normalizeFolderName(ch?.name ?? suggestedName(files[0]!))}`}
      label={ch ? 'Importar imagem…' : 'Novo personagem com imagem…'}
      title={ch ? `A imagem vira uma expressão de ${ch.name}. Escolha várias de uma vez se quiser.` : 'Cria o personagem com a imagem escolhida.'}
      target={(p) => {
        const d = findNode(p, source)?.node.data;
        return d ? [d.characterId, d.expressionId, p.characters.some((c) => c.id === d.characterId)] : null;
      }}
      onCommit={(p, added) => {
        const node = findNode(p, source)?.node;
        const done = node && applyCharacterImages(p, node.data.characterId, node.data.expressionId, added);
        if (!done) return;
        node.data.characterId = done.characterId;
        if ('expressionId' in node.data) node.data.expressionId = done.expressionId;
      }}
    >
      <AssetThumb id={shown?.assetId} />
    </ImportHere>
  );
}
