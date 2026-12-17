import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { create } from 'zustand';
import { UploadSimpleIcon } from '@phosphor-icons/react';
import { normalizeFolderName } from '../core/assetFolders';
import { newId } from '../core/ids';
import { stripMarkup } from '../core/text/markup';
import { refKey } from '../core/types';
import type { Character, Project, ValidationIssue, VariableDef, VarType } from '../core/types';
import { AssetOptions, AssetThumb, ImportHere } from './AssetField';
import { applyCharacterImages } from './characterImages';
import { FudeEmpty } from './fude';
import { FOLDERS, suggestedName } from './importFiles';
import { reveal } from './layout/reveal';
import { isOk, okPatch } from '../core/textAudit';
import { useEditor } from './store';
import { checkTexts, useTextAudit, useTextAuditFollow, type TextCut } from './textAudit/store';
import { confirmRemove, expressionEffect, UsedIn } from './uses';

/** cartao que Problemas pediu para mostrar; o proprio cartao rola ate ele, em qualquer janela */
export const useFound = create<{ id: string | null }>(() => ({ id: null }));

function showCard(panel: 'characters' | 'assets', id: string) {
  reveal(panel);
  useFound.setState({ id });
}

function useFoundCard(id: string) {
  const el = useRef<HTMLDivElement>(null);
  const found = useFound((s) => s.id === id);
  useEffect(() => {
    if (!found) return;
    el.current?.scrollIntoView({ block: 'nearest' });
    const t = setTimeout(() => useFound.setState({ id: null }), 1600);
    return () => clearTimeout(t);
  }, [found]);
  return { ref: el, found: found ? ' found' : '' };
}

const characterFolder = (name: string) => `${FOLDERS.characters}/${normalizeFolderName(name)}`;

const expressionOf = (p: Project, characterId: string, expressionId: string) =>
  p.characters.find((c) => c.id === characterId)?.expressions.find((e) => e.id === expressionId);

export function CharactersPanel() {
  const project = useEditor((s) => s.project)!;
  const { upsertCharacter, removeCharacter } = useEditor.getState();
  const add = () => {
    const ex = newId('expr');
    upsertCharacter({
      id: newId('char'),
      name: `Personagem ${project.characters.length + 1}`,
      color: '#88aaff',
      expressions: [{ id: ex, name: 'normal', assetId: null }],
      defaultExpressionId: ex,
    });
  };
  return (
    <div className="panel">
      <div className="row">
        <button onClick={add}>+ Personagem</button>
        <ImportHere kind="image" multiple label="+ Personagem com imagem…" title="A primeira imagem cria o personagem; as outras viram expressões dele. Também dá para soltar aqui."
          folder={(files) => characterFolder(suggestedName(files[0]!))}
          onCommit={(p, added) => { applyCharacterImages(p, null, null, added); }} />
      </div>
      {project.characters.length === 0 && (
        <FudeEmpty kind="vazio-personagens">
          <b>Nenhum personagem ainda</b>
          <span>Crie um com “+ Personagem”, traga uma imagem dele ou gere um no Gerador.</span>
        </FudeEmpty>
      )}
      {project.characters.map((c) => {
        const put = (patch: Partial<Character>) => upsertCharacter({ ...c, ...patch });
        return (
          <CharacterCard key={c.id} id={c.id}>
            <div className="row">
              <input type="color" value={c.color} onChange={(e) => put({ color: e.target.value })} />
              <input type="text" value={c.name} onChange={(e) => put({ name: e.target.value })} />
              <button className="icon danger" title="Apagar personagem" onClick={() => void confirmRemove('character', c.id, c.name).then((ok) => ok && removeCharacter(c.id))}>
                ✕
              </button>
            </div>
            <div className="section-title">Expressões</div>
            {c.expressions.map((x) => (
              <div key={x.id} className="row expr">
                <input
                  type="radio"
                  title="Expressão padrão"
                  checked={c.defaultExpressionId === x.id}
                  onChange={() => put({ defaultExpressionId: x.id })}
                />
                <input
                  type="text"
                  value={x.name}
                  onChange={(e) => put({ expressions: c.expressions.map((y) => (y.id === x.id ? { ...y, name: e.target.value } : y)) })}
                />
                <ImportHere
                  kind="image"
                  label={<UploadSimpleIcon size={14} />}
                  title={`Trazer do computador a imagem de “${x.name}”. Também dá para soltar o arquivo aqui.`}
                  folder={() => characterFolder(c.name)}
                  target={(p) => { const now = expressionOf(p, c.id, x.id); return now ? [now.assetId] : null; }}
                  onCommit={(p, added) => { expressionOf(p, c.id, x.id)!.assetId = added[0]!.id; }}
                >
                  <AssetThumb id={x.assetId} />
                  <select
                    aria-label={`Imagem de ${x.name}`}
                    value={x.assetId ?? ''}
                    onChange={(e) =>
                      put({ expressions: c.expressions.map((y) => (y.id === x.id ? { ...y, assetId: e.target.value || null } : y)) })
                    }
                  >
                    <option value="">(silhueta)</option>
                    <AssetOptions project={project} kind="image" />
                  </select>
                </ImportHere>
                <button
                  className="icon"
                  disabled={c.expressions.length <= 1}
                  onClick={async () => {
                    if (!(await confirmRemove('expression', x.id, x.name, expressionEffect(c.id, x.id)))) return;
                    const now = useEditor.getState().project?.characters.find((y) => y.id === c.id); // pode ter mudado com a pergunta aberta
                    if (!now || now.expressions.length <= 1) return;
                    const rest = now.expressions.filter((y) => y.id !== x.id);
                    upsertCharacter({ ...now, expressions: rest, defaultExpressionId: now.defaultExpressionId === x.id ? rest[0]?.id ?? null : now.defaultExpressionId });
                  }}
                >
                  ✕
                </button>
              </div>
            ))}
            <div className="row expr-add">
              <button onClick={() => put({ expressions: [...c.expressions, { id: newId('expr'), name: `expressão ${c.expressions.length + 1}`, assetId: null }] })}>
                + expressão
              </button>
              <ImportHere kind="image" multiple label="+ expressões com imagens…" title="Cada imagem vira uma expressão com o nome do arquivo. Também dá para soltar aqui."
                folder={() => characterFolder(c.name)}
                target={(p) => (p.characters.some((y) => y.id === c.id) ? [] : null)}
                onCommit={(p, added) => { applyCharacterImages(p, c.id, null, added); }} />
            </div>
            <UsedIn kind="character" id={c.id} />
          </CharacterCard>
        );
      })}
    </div>
  );
}

function CharacterCard({ id, children }: { id: string; children: ReactNode }) {
  const { ref, found } = useFoundCard(id);
  return <div ref={ref} className={'card' + found}>{children}</div>;
}

const NAME_RE = /^[A-Za-z_][\w]*$/;

/** nome da variavel: enquanto nao serve, fica so no campo (o projeto guarda o ultimo que serviu) */
function VariableName({ v, put }: { v: VariableDef; put(name: string): void }) {
  const variables = useEditor((s) => s.project!.variables);
  const [draft, setDraft] = useState<string | null>(null);
  const help = useId();
  const why = (name: string) =>
    !name ? 'Dê um nome à variável.'
    : !NAME_RE.test(name) ? 'Use letras sem acento, números e _ (sem começar por número).'
    : variables.some((x) => x.id !== v.id && x.name === name) ? `Já existe outra variável “${name}”.`
    : null;
  const name = draft ?? v.name;
  const bad = why(name);
  return (
    <>
      <input
        type="text"
        className={bad ? 'bad' : ''}
        aria-label="Nome da variável"
        aria-invalid={!!bad}
        aria-describedby={bad ? help : undefined}
        value={name}
        onChange={(e) => {
          const next = e.target.value.replace(/\s/g, '_');
          if (why(next)) return setDraft(next);
          setDraft(null);
          if (next !== v.name) put(next);
        }}
        onBlur={() => setDraft(null)}
      />
      {bad && <small id={help} className="field-why" role="alert">{bad}{draft !== null && v.name ? ` Continua “${v.name}” até lá.` : ''}</small>}
    </>
  );
}

export function VariablesPanel() {
  const project = useEditor((s) => s.project)!;
  const { upsertVariable, removeVariable } = useEditor.getState();
  const add = (isMemory: boolean) =>
    upsertVariable({
      id: newId('var'),
      name: `${isMemory ? 'memoria' : 'var'}_${project.variables.length + 1}`,
      type: 'bool',
      default: false,
      isMemory,
    });
  return (
    <div className="panel">
      <div className="row">
        <button onClick={() => add(false)}>+ Variável</button>
        <button onClick={() => add(true)}>+ Memória 🧠</button>
      </div>
      <small className="hint">Use no texto como {'{nome}'}. Memória 🧠 guarda um fato da história: começa falsa, e o node "Lembrar" a torna verdadeira.</small>
      {project.variables.length === 0 && (
        <FudeEmpty kind="vazio-variaveis">
          <b>Nenhuma variável ainda</b>
          <span>Variáveis guardam escolhas do jogador, como afeição ou um item pego.</span>
        </FudeEmpty>
      )}
      {project.variables.map((v) => {
        const put = (patch: Partial<VariableDef>) => upsertVariable({ ...v, ...patch });
        return (
          <div key={v.id} className="card">
            <div className="row var-name">
              <VariableName v={v} put={(name) => put({ name })} />
              <button className="icon danger" onClick={() => void confirmRemove('variable', v.id, v.name).then((ok) => ok && removeVariable(v.id))}>
                ✕
              </button>
            </div>
            <div className="row">
              <select
                value={v.type}
                disabled={v.isMemory}
                onChange={(e) => {
                  const type = e.target.value as VarType;
                  put({ type, default: type === 'bool' ? false : type === 'number' ? 0 : '' });
                }}
              >
                <option value="bool">verdadeiro/falso</option>
                <option value="number">número</option>
                <option value="string">texto</option>
              </select>
              {v.type === 'bool' ? (
                <select value={String(v.default)} onChange={(e) => put({ default: e.target.value === 'true' })}>
                  <option value="false">falso</option>
                  <option value="true">verdadeiro</option>
                </select>
              ) : (
                <input
                  type={v.type === 'number' ? 'number' : 'text'}
                  value={String(v.default)}
                  onChange={(e) => put({ default: v.type === 'number' ? Number(e.target.value) : e.target.value })}
                />
              )}
              <label className="inline">
                <input
                  type="checkbox"
                  checked={v.isMemory}
                  onChange={(e) => put({ isMemory: e.target.checked, ...(e.target.checked ? { type: 'bool', default: false } : {}) })}
                />
                🧠
              </label>
            </div>
            <input type="text" placeholder="descrição" value={v.description ?? ''} onChange={(e) => put({ description: e.target.value })} />
            <UsedIn kind="variable" id={v.id} />
          </div>
        );
      })}
    </div>
  );
}

const CUT_NAME: Record<TextCut['kind'], string> = { dialogue: 'Fala', choice: 'Escolha', text: 'Texto na tela', card: 'Cartão', menu: 'Menu principal' };
const short = (s: string) => {
  const plain = stripMarkup(s).replace(/\s+/g, ' ').trim();
  return plain.length > 60 ? `${plain.slice(0, 60)}…` : plain;
};

/** textos que nao cabem na tela, medidos com o palco de verdade (etapa 20) */
function TextAudit({ cuts }: { cuts: TextCut[] }) {
  const project = useEditor((s) => s.project);
  const name = useEditor((s) => s.projectName);
  const { select, updateNodeData } = useEditor.getState();
  const { busy, total, failed, project: checked, lang } = useTextAudit();
  const ran = checked === name;
  const languages = project?.languages;
  const inLang = languages?.list.find((l) => l.id === lang)?.name;
  useTextAuditFollow();
  if (!project || !name) return null;
  return (
    <>
      <div className="text-audit">
        <button disabled={!!busy} onClick={() => void checkTexts(name, project, inLang ? lang : null)} title="Mede cada fala, escolha, texto, cartão e menu no tamanho normal e no maior tamanho de leitura (160%)">
          Conferir textos
        </button>
        {!!languages?.list.length && (
          <select aria-label="Idioma conferido" title="Idioma conferido" value={inLang ? lang! : ''} onChange={(e) => void checkTexts(name, project, e.target.value || null)}>
            <option value="">{languages.baseName}</option>
            {languages.list.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
          </select>
        )}
        <small className="hint" role="status">
          {busy ? `Medindo ${busy.done} de ${busy.total}…` : failed ? 'A medida parou no meio. Tente de novo.' : !ran ? 'Acha textos cortados na tela.' : cuts.length ? `${cuts.length} de ${total} não cabem.` : `${total} textos conferidos: todos cabem.`}
        </small>
      </div>
      {cuts.map((c) => (
        <div key={c.key} className="issue warning clickable" title="Clique para ir ao node" onClick={() => select(c.ref, true)}>
          ⚠ {CUT_NAME[c.kind]}{c.page !== undefined ? `, página ${c.page + 1}` : ''}: {c.how === 'scroll' ? 'só cabe rolando' : `passa ${c.px} px do espaço`}
          {c.scale > 1 ? ` com a letra em ${Math.round(c.scale * 100)}%` : ''}. <q>{short(c.text)}</q>
          <button className="issue-file" title="Some da lista até este texto ou o estilo mudar"
            onClick={(e) => {
              e.stopPropagation();
              const node = project.graphs.find((g) => g.id === c.ref.graphId)?.nodes.find((n) => n.id === c.ref.nodeId);
              if (node) updateNodeData(c.ref, okPatch(node, c.hash));
            }}>
            Está bom assim
          </button>
        </div>
      ))}
    </>
  );
}

export function ProblemsPanel({ issues }: { issues: ValidationIssue[] }) {
  const select = useEditor((s) => s.select);
  const project = useEditor((s) => s.project);
  const name = useEditor((s) => s.projectName);
  const audit = useTextAudit();
  const cuts = useMemo(() => {
    if (!project || audit.project !== name || !audit.cuts.length) return [];
    const nodes = new Map(project.graphs.flatMap((g) => g.nodes.map((n) => [refKey({ graphId: g.id, nodeId: n.id }), n] as const)));
    return audit.cuts.filter((c) => {
      const node = nodes.get(refKey(c.ref));
      return node && !isOk(node, c.hash);
    });
  }, [project, name, audit]);
  if (issues.length === 0 && !cuts.length)
    return (
      <div className="panel">
        <FudeEmpty kind="ok-problemas">
          <b>Nenhum problema encontrado</b>
          <span>O projeto está pronto para jogar.</span>
        </FudeEmpty>
        <TextAudit cuts={cuts} />
      </div>
    );
  return (
    <div className="panel">
      <TextAudit cuts={cuts} />
      {issues.map((i, k) => {
        const { ref, characterId, assetId } = i;
        const go = ref ? () => select(ref, true)
          : characterId ? () => showCard('characters', characterId)
          : assetId ? () => showCard('assets', assetId) : undefined;
        return (
          <div
            key={k}
            className={`issue ${i.severity} ${go ? 'clickable' : ''}`}
            onClick={go}
            title={ref ? 'Clique para ir ao node' : characterId ? 'Clique para ir ao personagem' : assetId ? 'Clique para ir ao arquivo' : undefined}
          >
            {i.severity === 'error' ? '⛔' : '⚠'} {i.message}
            {assetId && (ref || characterId) && (
              <button className="issue-file" onClick={(e) => { e.stopPropagation(); showCard('assets', assetId); }}>Ver arquivo</button>
            )}
          </div>
        );
      })}
    </div>
  );
}
