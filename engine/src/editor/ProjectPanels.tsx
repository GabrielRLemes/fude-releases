import { useRef, useState } from 'react';
import { newId } from '../core/ids';
import type { Character, ValidationIssue, VariableDef, VarType } from '../core/types';
import { FudeEmpty } from './fude';
import { useEditor } from './store';

export function CharactersPanel() {
  const project = useEditor((s) => s.project)!;
  const { upsertCharacter, removeCharacter } = useEditor.getState();
  const imgs = project.assets.filter((a) => a.kind === 'image');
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
      <button onClick={add}>+ Personagem</button>
      {project.characters.length === 0 && (
        <FudeEmpty kind="vazio-personagens">
          <b>Nenhum personagem ainda</b>
          <span>Crie um com “+ Personagem” ou gere um no Gerador.</span>
        </FudeEmpty>
      )}
      {project.characters.map((c) => {
        const put = (patch: Partial<Character>) => upsertCharacter({ ...c, ...patch });
        return (
          <div key={c.id} className="card">
            <div className="row">
              <input type="color" value={c.color} onChange={(e) => put({ color: e.target.value })} />
              <input type="text" value={c.name} onChange={(e) => put({ name: e.target.value })} />
              <button className="icon danger" title="Apagar personagem" onClick={() => removeCharacter(c.id)}>
                ✕
              </button>
            </div>
            <div className="section-title">Expressões</div>
            {c.expressions.map((x) => (
              <div key={x.id} className="row">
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
                <select
                  value={x.assetId ?? ''}
                  onChange={(e) =>
                    put({ expressions: c.expressions.map((y) => (y.id === x.id ? { ...y, assetId: e.target.value || null } : y)) })
                  }
                >
                  <option value="">(silhueta)</option>
                  {imgs.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}
                    </option>
                  ))}
                </select>
                <button
                  className="icon"
                  disabled={c.expressions.length <= 1}
                  onClick={() => {
                    const rest = c.expressions.filter((y) => y.id !== x.id);
                    put({ expressions: rest, defaultExpressionId: c.defaultExpressionId === x.id ? rest[0]?.id ?? null : c.defaultExpressionId });
                  }}
                >
                  ✕
                </button>
              </div>
            ))}
            <button onClick={() => put({ expressions: [...c.expressions, { id: newId('expr'), name: `expressão ${c.expressions.length + 1}`, assetId: null }] })}>
              + expressão
            </button>
          </div>
        );
      })}
    </div>
  );
}

const NAME_RE = /^[A-Za-z_][\w]*$/;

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
      <small className="hint">Use no texto como {'{nome}'}. Memórias são bool que o node "Lembrar" liga.</small>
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
            <div className="row">
              <input
                type="text"
                className={NAME_RE.test(v.name) ? '' : 'bad'}
                value={v.name}
                onChange={(e) => put({ name: e.target.value.replace(/\s/g, '_') })}
              />
              <button className="icon danger" onClick={() => removeVariable(v.id)}>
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
                <option value="bool">bool</option>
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
          </div>
        );
      })}
    </div>
  );
}

export function AssetsPanel() {
  const project = useEditor((s) => s.project)!;
  const projectName = useEditor((s) => s.projectName)!;
  const store = useEditor((s) => s.store);
  const { addAsset, removeAsset, setStatus, mutate } = useEditor.getState();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const upload = async (files: FileList | null) => {
    if (!files) return;
    setBusy(true);
    for (const file of Array.from(files)) {
      try {
        const r = await store.uploadAsset(projectName, file);
        addAsset({ id: newId('asset'), kind: r.kind, name: file.name.replace(/\.[^.]+$/, ''), file: r.file });
      } catch (e) {
        setStatus(`Falha ao enviar ${file.name}: ${(e as Error).message}`);
      }
    }
    setBusy(false);
  };
  return (
    <div className="panel">
      <input ref={input} type="file" multiple hidden accept="image/*,audio/*,video/mp4,video/webm" onChange={(e) => void upload(e.target.files)} />
      <button disabled={busy} onClick={() => input.current?.click()}>
        {busy ? 'Enviando…' : '+ Importar arquivos'}
      </button>
      <small className="hint">Imagens (png, jpg, webp, gif), áudio (mp3, ogg, wav) e vídeo (mp4, webm), até 50 MB.</small>
      {project.assets.length === 0 && (
        <FudeEmpty kind="vazio-arquivos">
          <b>Nenhum arquivo no projeto</b>
          <span>Importe fundos, sprites, músicas e vídeos.</span>
        </FudeEmpty>
      )}
      {project.assets.map((a) => (
        <div key={a.id} className="card asset">
          {a.kind === 'image' ? <img src={store.assetUrl(projectName, a)} alt="" /> : <span className="asset-kind">{a.kind}</span>}
          <input
            type="text"
            value={a.name}
            onChange={(e) =>
              mutate((p) => {
                const x = p.assets.find((y) => y.id === a.id);
                if (x) x.name = e.target.value;
              })
            }
          />
          <button className="icon danger" title="Remover do projeto (o arquivo fica na pasta)" onClick={() => removeAsset(a.id)}>
            ✕
          </button>
        </div>
      ))}
    </div>
  );
}

export function ProblemsPanel({ issues }: { issues: ValidationIssue[] }) {
  const select = useEditor((s) => s.select);
  if (issues.length === 0)
    return (
      <FudeEmpty kind="ok-problemas">
        <b>Nenhum problema encontrado</b>
        <span>O projeto está pronto para jogar.</span>
      </FudeEmpty>
    );
  return (
    <div className="panel">
      {issues.map((i, k) => (
        <div
          key={k}
          className={`issue ${i.severity} ${i.ref ? 'clickable' : ''}`}
          onClick={() => i.ref && select(i.ref, true)}
          title={i.ref ? 'Clique para ir ao node' : undefined}
        >
          {i.severity === 'error' ? '⛔' : '⚠'} {i.message}
        </div>
      ))}
    </div>
  );
}
