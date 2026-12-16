// Tela inicial (etapa 4a): a Fude + recentes + criar/abrir/importar. Tambem o aviso de projeto corrompido.
// O renderer so conhece refs opacos; caminhos aparecem apenas como texto (ProjectEntry.location).

import { ArrowLeftIcon, FileIcon, FolderOpenIcon, FolderSimplePlusIcon, PlusIcon, XIcon } from '@phosphor-icons/react';
import { useMemo, useState } from 'react';
import { BRAND } from '../brand';
import { FudeArt } from './fude';
import type { ProjectEntry, RecoverFrom, Version } from './projectStore';

const ago = (t: number) => {
  if (!t) return '';
  const s = (Date.now() - t) / 1000;
  if (s < 60) return 'agora';
  if (s < 3600) return `há ${Math.floor(s / 60)} min`;
  if (s < 86400) return `há ${Math.floor(s / 3600)} h`;
  if (s < 2 * 86400) return 'ontem';
  return new Date(t).toLocaleDateString('pt-BR', { day: '2-digit', month: 'short', year: 'numeric' });
};

/** C:\Users\x\Documents\a\b\c -> C:\…\a\b\c (o completo vai no title) */
const shortPath = (p: string) => {
  const sep = p.includes('\\') ? '\\' : '/';
  const parts = p.split(/[\\/]+/).filter(Boolean);
  return parts.length <= 4 ? p : [parts[0], '…', ...parts.slice(-3)].join(sep);
};

export function StartScreen({ entries, current, currentTitle, isDesktop, busy, onOpen, onNew, onOpenFile, onReveal, onForget, onBack }: {
  entries: ProjectEntry[];
  /** ref do projeto que ja esta aberto (volta da tela inicial) */
  current: string | null;
  currentTitle?: string;
  isDesktop: boolean;
  /** texto de "trabalhando…" (abrindo, importando); bloqueia as acoes */
  busy: string | null;
  onOpen: (ref: string) => void;
  onNew: (where: 'default' | 'pick') => void;
  onOpenFile: () => void;
  onReveal: (ref: string) => void;
  onForget: (ref: string) => void;
  onBack?: () => void;
}) {
  const [q, setQ] = useState('');
  const shown = useMemo(() => {
    const t = q.trim().toLowerCase();
    return t ? entries.filter((e) => `${e.title} ${e.name} ${e.location}`.toLowerCase().includes(t)) : entries;
  }, [entries, q]);
  const last = entries.find((e) => !e.missing);

  return (
    <main className="start-screen" aria-busy={!!busy}>
      <section className="start-hero">
        <FudeArt kind="inicio-hero" size={300} lines />
        <h1 className="brand-title">{BRAND.name}</h1>
        <p className="start-sub">Escreva, ligue e jogue sua visual novel.</p>
        <div className="start-actions">
          {onBack && current ? (
            <button className="primary" disabled={!!busy} onClick={onBack} title="Voltar ao projeto aberto">
              <ArrowLeftIcon size={16} /> Voltar para “{currentTitle ?? 'projeto'}”
            </button>
          ) : last ? (
            <button className="primary" disabled={!!busy} onClick={() => onOpen(last.ref)} title={last.location}>
              Continuar “{last.title}”
            </button>
          ) : null}
          <button disabled={!!busy} onClick={() => onNew('default')}>
            <PlusIcon size={16} /> Novo projeto
          </button>
          {isDesktop && (
            <>
              <button disabled={!!busy} onClick={() => onNew('pick')} title="Criar o projeto numa pasta escolhida por você">
                <FolderSimplePlusIcon size={16} /> Novo em outra pasta…
              </button>
              <button disabled={!!busy} onClick={onOpenFile} title={`Abrir um arquivo .${BRAND.projectExt}, deste ou de outro computador`}>
                <FileIcon size={16} /> Abrir projeto…
              </button>
            </>
          )}
        </div>
        <p className="start-busy" role="status">{busy ?? ''}</p>
      </section>

      <section className="start-recent" aria-label="Projetos recentes">
        <header>
          <h2>Recentes</h2>
          {(entries.length > 6 || q) && <input type="search" placeholder="Filtrar…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Filtrar projetos" />}
        </header>
        {!entries.length ? (
          <p className="muted">Nenhum projeto ainda. Comece com “Novo projeto”.</p>
        ) : !shown.length ? (
          <p className="muted">Nada com “{q}”.</p>
        ) : (
          <ul>
            {shown.map((e) => (
              <li key={e.ref} className={`${e.ref === current ? 'current' : ''} ${e.missing ? 'missing' : ''}`}>
                <button
                  className="start-open"
                  disabled={!!busy || e.missing}
                  onClick={() => onOpen(e.ref)}
                  title={e.missing ? 'Arquivo não encontrado (movido ou apagado?)' : e.location}
                >
                  <span className="start-title">
                    {e.title}
                    {e.ref === current && <em className="tag">aberto</em>}
                    {e.legacy && <em className="tag" title={`Formato antigo (project.json). Ao abrir, vira .${BRAND.projectExt}; o arquivo antigo fica intacto.`}>formato antigo</em>}
                    {e.missing && <em className="tag warn">não encontrado</em>}
                  </span>
                  <span className="start-meta">
                    <span className="start-loc">{shortPath(e.location)}</span>
                    <span>{ago(e.modified)}</span>
                  </span>
                </button>
                <span className="start-row-actions">
                  {isDesktop && !e.missing && (
                    <button className="ghost icon" title="Mostrar na pasta" aria-label={`Mostrar ${e.title} na pasta`} onClick={() => onReveal(e.ref)}>
                      <FolderOpenIcon size={16} />
                    </button>
                  )}
                  {/* legado sem .feng e web nao tem como reabrir pelo dialogo: so some da lista o que da para trazer de volta */}
                  {e.ref !== current && isDesktop && (!e.legacy || e.missing) && (
                    <button disabled={!!busy} className="ghost icon" title="Tirar da lista (não apaga nada)" aria-label={`Tirar ${e.title} da lista`} onClick={() => onForget(e.ref)}>
                      <XIcon size={16} />
                    </button>
                  )}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </main>
  );
}

/** projeto que nao abriu: oferece as saidas, nunca sobrescreve nada sozinho */
const when = ({ savedAt, revision }: Version) =>
  `${new Date(savedAt).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })}, revisão ${revision}`;

/** O .feng da pasta foi trocado (copiado de outro computador, OneDrive...) e difere do projeto em edição. */
export function ConflictScreen({ title, mine, file, busy, onPick, onCancel }: {
  title: string;
  mine: Version;
  file: Version;
  busy: boolean;
  onPick: (keep: 'mine' | 'file') => void;
  onCancel: () => void;
}) {
  return (
    <main className="boot-error recover-screen">
      <FudeArt kind="busca-vazia" size={150} />
      <h1 className="boot-title">“{title}” tem duas versões</h1>
      <p>O arquivo .{BRAND.projectExt} da pasta foi trocado e é diferente do projeto que estava em edição aqui. Escolha qual abrir. A outra também fica guardada, como um projeto à parte.</p>
      <div className="boot-actions">
        <button disabled={busy} onClick={() => onPick('mine')}>Abrir a que eu editava ({when(mine)})</button>
        <button disabled={busy} onClick={() => onPick('file')}>Abrir a do arquivo .{BRAND.projectExt} ({when(file)})</button>
        <button disabled={busy} onClick={onCancel}>Voltar</button>
      </div>
    </main>
  );
}

export function RecoverScreen({ title, hasBak, hasLegacy, hasPackage, isDesktop, busy = false, onPick, onReveal, onCancel }: {
  title: string;
  /** recuperando: botoes travados (um clique so) */
  busy?: boolean;
  hasBak: boolean;
  hasLegacy: boolean;
  hasPackage: boolean;
  isDesktop: boolean;
  onPick: (from: RecoverFrom) => void;
  onReveal: () => void;
  onCancel: () => void;
}) {
  return (
    <main className="boot-error recover-screen">
      <FudeArt kind="erro" size={150} lines />
      <h1 className="boot-title">“{title}” não abriu</h1>
      <p>
        O projeto está danificado ou incompleto. Nada foi alterado.
        {hasBak || hasLegacy || hasPackage ? ' Escolha de onde recuperar; o arquivo danificado é guardado ao lado, com outro nome.' : ' Não há cópia de segurança para recuperar.'}
      </p>
      <div className="boot-actions">
        {hasBak && <button className="primary" disabled={busy} onClick={() => onPick('bak')}>Recuperar a última cópia de segurança</button>}
        {hasPackage && <button disabled={busy} onClick={() => onPick('package')}>Recuperar do arquivo .{BRAND.projectExt} completo</button>}
        {hasLegacy && <button disabled={busy} onClick={() => onPick('legacy')}>Recuperar do project.json antigo</button>}
        {isDesktop && <button onClick={onReveal}>Mostrar na pasta</button>}
        <button disabled={busy} onClick={onCancel}>Voltar</button>
      </div>
    </main>
  );
}
