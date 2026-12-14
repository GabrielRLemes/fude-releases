// Janela de geracao com ComfyUI: personagem (ficha), expressoes, variacao (pose/roupa/penteado), cenario e item.
// Consistencia de personagem segue a estrategia vencedora da bateria (testes/consistencia, S4): ver core/gen/identity.ts.

import { useEffect, useRef, useState } from 'react';
import { create } from 'zustand';
import { facePrompt, headBox, identityPrompt, isBlackImage, VARIATION } from '../../core/gen/identity';
import type { ComfyModels, ControlType, GenRequest } from '../../core/gen/workflow';
import { newId } from '../../core/ids';
import type { Character, CharacterIdentity } from '../../core/types';
import { askText } from '../dialogs';
import { useEditor } from '../store';
import { comfy, cropSquare, flattenOnWhite, flipped, loadPixels, rectMask, type ComfyStatus, type OutImage } from './comfyClient';
import { FudeEmpty } from '../fude';
import { ConfigBar, Field, IdentityFields, ImagePicker, Pick, RectOnImage, Section, Slider, Toggle, type ImageRef, type Rect } from './genParts';
import {
  clipVisionFor,
  CONTROL_RE,
  defaultKind,
  defaultShared,
  defaultStyle,
  diffusionModels,
  KINDS,
  parseExpressions,
  reconcile,
  VAR_PLACEHOLDER,
  type GenKind,
  type IdentityDraft,
  type KindState,
  type SharedState,
  type VarMode,
} from './presets';

type Slot = 'control' | 'ref' | 'base';
type JobMeta = {
  kind: GenKind;
  label: string;
  crop?: Rect & { aspect: number };
  identity?: IdentityDraft;
  charId?: string;
  lock?: { faceRef: string; prompt: string; reference: NonNullable<GenRequest['reference']> };
  lockOf?: string;
  retried?: boolean;
  /** projeto de origem (padrao: o aberto ao enviar) */
  project?: string;
};
interface Job extends JobMeta {
  project: string;
  id: string;
  req: GenRequest;
  state: 'pending' | 'running' | 'done' | 'error' | 'lost';
  info: string;
  images: OutImage[];
  saved: Record<string, string>;
  flipped: Record<string, boolean>;
  /** pos-processamento (imagem preta / trava de rosto) ja disparado */
  post?: boolean;
}

// sobrevive a fechar/abrir a janela (nao vai para o disco). Imagens/alvo valem para `project`; pedidos levam o proprio projeto.
const RECT0: Rect = { x: 0.3, y: 0.04, w: 0.4, h: 0.22 };
const useGen = create<{
  project: string;
  jobs: Job[];
  images: Partial<Record<GenKind, Partial<Record<Slot, ImageRef | null>>>>;
  rect: Rect;
  target: string;
  /** personagem dona do sprite base das Expressoes ('' = sprite avulso: nao usa ficha) */
  exprChar: string;
}>(() => ({ project: '', jobs: [], images: {}, rect: RECT0, target: '', exprChar: '' }));
const patchJob = (id: string, p: Partial<Job>) => useGen.setState((s) => ({ jobs: s.jobs.map((j) => (j.id === id ? { ...j, ...p } : j)) }));

const LS = 't3vn.gen.v2';
interface Saved {
  kind: GenKind;
  shared: SharedState;
  kinds: Partial<Record<GenKind, KindState>>;
}
function loadSaved(): Saved {
  const d = defaultShared();
  try {
    const raw = JSON.parse(localStorage.getItem(LS) ?? '') as Partial<Saved>;
    const sh = raw.shared ?? d;
    return {
      kind: KINDS.some((k) => k.id === raw.kind) ? raw.kind! : 'character',
      shared: {
        ...d,
        ...sh,
        negative: { ...d.negative, ...sh.negative },
        fam: { sdxl: { ...d.fam.sdxl, ...sh.fam?.sdxl }, krea2: { ...d.fam.krea2, ...sh.fam?.krea2 } },
      },
      kinds: Object.fromEntries(
        Object.entries(raw.kinds ?? {})
          .filter(([k]) => KINDS.some((x) => x.id === k))
          .map(([k, v]) => {
            const def = defaultKind(k as GenKind, sh.family ?? 'sdxl');
            return [k, { ...def, ...v, ident: { ...def.ident, ...(v as KindState).ident } }];
          }),
      ),
    };
  } catch {
    return { kind: 'character', shared: d, kinds: {} };
  }
}

const join = (...parts: string[]) => parts.map((p) => p.trim().replace(/[,\s]+$/, '')).filter(Boolean).join(', ');
const slug = (s: string) => s.normalize('NFD').replace(/[^\w-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40) || 'imagem';
const imgKey = (im: OutImage) => `${im.subfolder}/${im.filename}`;
const savedKey = (projectName: string, im: OutImage, flip: boolean) => `${projectName}|${imgKey(im)}${flip ? '|espelho' : ''}`;
const GB = (b?: number) => (b ? `${(b / 1024 ** 3).toFixed(1)} GB` : '');
const pct = (pos: number, size: number) => (size >= 1 ? 0 : (pos / (1 - size)) * 100);
/** recorte do rosto via background (largura fixa da miniatura, altura pela proporcao do recorte) */
const faceStyle = (url: string, c: NonNullable<Job['crop']>): React.CSSProperties => ({
  backgroundImage: `url("${url}")`,
  backgroundSize: `${100 / c.w}% auto`,
  backgroundPosition: `${pct(c.x, c.w)}% ${pct(c.y, c.h)}%`,
  aspectRatio: String(c.aspect),
});
const VAR_LABEL: Record<VarMode, string> = { pose: 'Pose', outfit: 'Roupa', hair: 'Penteado' };

export function GeneratorWindow({ onClose, docked = false, onToggleFullscreen }: { onClose: () => void; docked?: boolean; onToggleFullscreen?: () => void }) {
  const project = useEditor((s) => s.project)!;
  const projectName = useEditor((s) => s.projectName)!;
  const store = useEditor((s) => s.store);
  const gen = useGen();
  // imagens, alvo e base das Expressoes sao do projeto aberto: ao trocar de projeto, zera (pedidos ficam, filtrados por projeto)
  const same = gen.project === projectName;
  useEffect(() => {
    if (useGen.getState().project !== projectName) useGen.setState({ project: projectName, images: {}, rect: RECT0, target: '', exprChar: '' });
  }, [projectName]);
  const jobs = gen.jobs;
  const myJobs = jobs.filter((j) => j.project === projectName);
  const images = same ? gen.images : {};
  const rect = gen.rect;
  const target = same ? gen.target : '';
  const exprChar = same ? gen.exprChar : '';

  const [saved, setSaved] = useState(loadSaved);
  const { shared, kind } = saved;
  const ks = saved.kinds[kind] ?? defaultKind(kind, shared.family);
  const fam = shared.fam[shared.family];
  const sdxl = shared.family === 'sdxl';
  useEffect(() => {
    try {
      localStorage.setItem(LS, JSON.stringify(saved));
    } catch {
      /* preferencia opcional */
    }
  }, [saved]);
  const setShared = (p: Partial<SharedState>) => setSaved((s) => ({ ...s, shared: { ...s.shared, ...p } }));
  const setKs = (p: Partial<KindState>) =>
    setSaved((s) => ({ ...s, kinds: { ...s.kinds, [s.kind]: { ...(s.kinds[s.kind] ?? defaultKind(s.kind, s.shared.family)), ...p } } }));
  const setFam = (p: Partial<typeof fam>) => setShared({ fam: { ...shared.fam, [shared.family]: { ...fam, ...p } } });

  const img = images[kind] ?? {};
  const setImg = (k: GenKind, slot: Slot, v: ImageRef | null) => useGen.setState((s) => ({ images: { ...s.images, [k]: { ...s.images[k], [slot]: v } } }));
  const targetChar = project.characters.find((c) => c.id === target) ?? null;

  // ---- status / modelos ----
  const [status, setStatus] = useState<ComfyStatus | null>(null);
  const [models, setModels] = useState<ComfyModels | null>(null);
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const [showCfg, setShowCfg] = useState(false);
  const [zoom, setZoom] = useState<string | null>(null);
  const online = !!status?.online;

  useEffect(() => {
    let alive = true;
    const tick = async () => {
      try {
        const s = await comfy.status();
        if (alive) setStatus(s);
      } catch {
        /* servidor do app caiu? tenta de novo */
      }
    };
    void tick();
    const t = window.setInterval(tick, 4000);
    return () => {
      alive = false;
      window.clearInterval(t);
    };
  }, []);

  const loadModels = async (refresh = false) => {
    try {
      const m = await comfy.models(refresh);
      setModels(m);
      setSaved((s) => ({ ...s, shared: reconcile(s.shared, m) }));
      if (refresh) setMsg('Lista de modelos atualizada.');
    } catch (e) {
      setMsg((e as Error).message);
    }
  };
  useEffect(() => {
    if (online && !models) void loadModels();
    if (!online) setModels(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [online]);

  // ---- acompanhamento dos pedidos: uma rodada por vez, resultados num unico setState ----
  const polling = useRef(false);
  useEffect(() => {
    const active = jobs.filter((j) => j.state === 'pending' || j.state === 'running');
    if (!active.length || polling.current) return;
    const t = window.setTimeout(async () => {
      polling.current = true;
      const patches = new Map<string, Partial<Job>>();
      for (const j of active) {
        try {
          const r = await comfy.job(j.id);
          if (r.state === 'pending') patches.set(j.id, { state: 'pending', info: `na fila (${r.position})` });
          else if (r.state === 'running') patches.set(j.id, { state: 'running', info: r.progress ? `gerando ${r.progress.value}/${r.progress.max}` : 'gerando…' });
          else if (r.state === 'done') patches.set(j.id, { state: 'done', info: '', images: r.images });
          else patches.set(j.id, { state: r.state, info: r.error });
        } catch (e) {
          patches.set(j.id, { info: (e as Error).message });
        }
      }
      polling.current = false;
      useGen.setState((s) => ({ jobs: s.jobs.map((j) => (patches.has(j.id) ? { ...j, ...patches.get(j.id) } : j)) }));
    }, 1000);
    return () => window.clearTimeout(t);
  }, [jobs]);

  async function submit(req: GenRequest, meta: JobMeta) {
    const r = await comfy.generate(req);
    useGen.setState((s) => ({ jobs: [{ ...meta, project: meta.project ?? projectName, id: r.promptId, req, state: 'pending', info: 'enviado', images: [], saved: {}, flipped: {} }, ...s.jobs] }));
  }

  /** 2a passada: inpaint so na cabeca do resultado com a referencia do rosto (trava de rosto) */
  async function submitLock(j: Job, im: OutImage) {
    if (!j.lock) return;
    const url = comfy.viewUrl(im);
    const px = await loadPixels(url);
    const hb = headBox(px.data, px.width, px.height);
    if (!hb || hb.figure.w > 0.995) throw new Error('A trava de rosto precisa de fundo transparente: ligue "Remover fundo".');
    const flat = await flattenOnWhite(url);
    const base = await comfy.upload(flat.blob, 'trava.png');
    const mask = await comfy.upload(await rectMask(px.width, px.height, hb.head), 'trava-mascara.png');
    await submit(
      {
        ...j.req,
        prompt: j.lock.prompt,
        control: null,
        reference: { ...j.lock.reference, image: j.lock.faceRef, weight: VARIATION.lockWeight, end: 1 },
        base: { image: base, mask, denoise: VARIATION.lockDenoise },
        batch: 1,
        seed: j.req.seed + 1,
      },
      { kind: j.kind, label: `${j.label} · rosto travado`, charId: j.charId, lockOf: j.id, project: j.project },
    );
  }

  // pos-processamento: refaz imagem preta (NaN do VAE) uma vez; dispara a trava de rosto
  useEffect(() => {
    for (const j of jobs) {
      if (j.state !== 'done' || j.post) continue;
      patchJob(j.id, { post: true });
      void (async () => {
        let black = false;
        for (const im of j.images) {
          const px = await loadPixels(comfy.viewUrl(im));
          if (isBlackImage(px.data, px.width * px.height)) black = true;
        }
        if (black) {
          if (j.retried) return patchJob(j.id, { state: 'error', info: 'Imagem preta de novo (falha do VAE). Troque a seed ou o sampler.' });
          patchJob(j.id, { state: 'error', info: 'Imagem preta (falha do VAE): refazendo com outra seed.' });
          const { id: _id, req, state: _s, info: _i, images: _im, saved: _sv, flipped: _f, post: _p, ...meta } = j;
          return submit({ ...req, seed: req.seed + 1 }, { ...meta, retried: true });
        }
        if (j.lock) {
          patchJob(j.id, { info: 'travando o rosto…' });
          for (const im of j.images) await submitLock(j, im);
          patchJob(j.id, { info: 'antes da trava (resultado final acima ↑)' });
        }
      })().catch((e: Error) => patchJob(j.id, { info: e.message }));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [jobs]);

  // ---- montar e enviar ----
  function common(seed: number): GenRequest {
    if (!models) throw new Error('Aguarde a lista de modelos do ComfyUI.');
    return {
      family: shared.family,
      checkpoint: shared.checkpoint,
      unet: shared.unet,
      textEncoder: shared.textEncoder,
      clipType: shared.clipType,
      vae: sdxl ? shared.sdxlVae : shared.vae,
      prompt: join(ks.style, ks.subject),
      negative: join(shared.negative[shared.family], ks.negativeExtra),
      width: ks.width,
      height: ks.height,
      batch: ks.batch,
      steps: fam.steps,
      cfg: fam.cfg,
      sampler: fam.sampler,
      scheduler: fam.scheduler,
      seed,
      loras: shared.loras.filter((l) => l.name),
      control: null,
      reference: null,
      base: null,
      removeBg: ks.removeBg && models.features.removeBg ? { model: shared.rembgModel } : null,
      upscale: ks.upscale && shared.upscaleModel ? { model: shared.upscaleModel } : null,
      filenamePrefix: `T3VN/${projectName}/${kind}`,
    };
  }

  /** ControlNet/IPAdapter manuais (Personagem, Cenario, Item) */
  function manualAux(req: GenRequest): GenRequest {
    if (!sdxl || !models) return req;
    let { control, reference } = req;
    if (ks.controlOn) {
      if (!img.control) throw new Error('Escolha a imagem de controle (pose/estrutura) ou desligue o ControlNet.');
      control = {
        type: ks.controlType,
        image: img.control.name,
        model: ks.controlModel || models.controlnets.find((c) => CONTROL_RE[ks.controlType].test(c)) || '',
        strength: ks.controlStrength,
        end: ks.controlEnd,
        preprocess: ks.preprocess,
      };
    }
    if (ks.refOn) {
      if (!img.ref) throw new Error('Escolha a imagem de referência ou desligue a Referência.');
      reference = { image: img.ref.name, ipadapter: shared.ipadapter, clipVision: shared.clipVision, weight: ks.refWeight };
    }
    return { ...req, control, reference };
  }

  /** sprite de referencia da ficha: url, pixels e caixas da cabeca */
  async function refSprite(ch: Character) {
    const id = ch.identity;
    if (!id) throw new Error(`Preencha a ficha de ${ch.name} (abaixo).`);
    const asset = project.assets.find((a) => a.id === id.refAssetId);
    if (!asset) throw new Error(`Escolha o sprite de referência da ficha de ${ch.name}.`);
    const url = store.assetUrl(projectName, asset);
    const px = await loadPixels(url);
    const hb = headBox(px.data, px.width, px.height);
    if (!hb || hb.figure.w > 0.995) throw new Error('O sprite de referência precisa ter fundo transparente (gere com "Remover fundo").');
    return { id, url, px, hb };
  }

  async function generate() {
    setBusy(true);
    setMsg('');
    try {
      const seed = shared.randomSeed ? Math.floor(Math.random() * 2 ** 32) : shared.seed;
      const req = common(seed);
      if (kind === 'character') {
        const ident = ks.ident;
        const hasIdent = !!(ident.face || ident.body || ident.hair || ident.outfit);
        const prompt = hasIdent ? identityPrompt({ ...ident, refAssetId: null }, { extra: ks.subject }, ks.style) : join(ks.style, ks.subject);
        await submit(manualAux({ ...req, prompt }), { kind, label: ks.subject.trim().slice(0, 40) || (hasIdent ? 'da ficha' : 'Personagem'), identity: hasIdent ? { ...ident } : undefined });
      } else if (kind === 'expression') {
        if (!img.base) throw new Error('Escolha a personagem (com ficha) ou o sprite base.');
        if (rect.w < 0.02 || rect.h < 0.02) throw new Error('Arraste sobre o sprite para marcar a área do rosto.');
        const list = parseExpressions(ks.expressions);
        if (!list.length) throw new Error('Escreva ao menos uma expressão (nome: prompt).');
        const ident = exprChar && exprChar === target ? targetChar?.identity : undefined;
        const mask = await comfy.upload(await rectMask(img.base.width, img.base.height, rect), 'mascara.png');
        const crop = { ...rect, aspect: (rect.w * img.base.width) / (rect.h * img.base.height) };
        for (const e of list) {
          const prompt = ident ? facePrompt(ident, { extra: e.prompt }, ks.style) : join(ks.style, 'face, same character, consistent art style', ks.subject, e.prompt, 'white background');
          await submit({ ...req, prompt, base: { image: img.base.name, mask, denoise: ks.denoise } }, { kind, label: e.name, crop, charId: ident ? targetChar?.id : undefined });
        }
      } else if (kind === 'variation') {
        if (!sdxl) throw new Error('A Variação usa referência (IPAdapter) e ControlNet: escolha a família SDXL.');
        if (!targetChar) throw new Error('Escolha a personagem.');
        if (!models!.ipadapters.length || !models!.controlnets.some((c) => CONTROL_RE.openpose.test(c))) throw new Error('Faltam modelos de IPAdapter ou ControlNet OpenPose no ComfyUI.');
        const { id, url, px, hb } = await refSprite(targetChar);
        const faceRef = await comfy.upload(await cropSquare(url, hb.face), 'rosto.png');
        const mode = ks.varMode;
        const text = ks.varText.trim();
        if (mode !== 'pose' && !text) throw new Error(mode === 'outfit' ? 'Descreva a nova roupa.' : 'Descreva o novo penteado.');
        let controlImage: string;
        if (mode === 'pose') {
          if (!img.control) throw new Error('Escolha a imagem com a pose.');
          controlImage = img.control.name;
        } else controlImage = await comfy.upload((await flattenOnWhite(url)).blob, 'sprite.png');
        const ctrl = mode === 'pose' ? VARIATION.poseControl : VARIATION.keepControl;
        const reference = { image: faceRef, ipadapter: shared.ipadapter, clipVision: shared.clipVision, weight: VARIATION.refWeight, end: VARIATION.refEnd };
        const over = mode === 'outfit' ? { outfit: text } : mode === 'hair' ? { hair: text } : { extra: text };
        await submit(
          {
            ...req,
            width: px.width,
            height: px.height,
            prompt: identityPrompt(id, over, ks.style),
            reference,
            control: { type: 'openpose', image: controlImage, model: models!.controlnets.find((c) => CONTROL_RE.openpose.test(c))!, strength: ctrl.strength, end: ctrl.end, preprocess: true },
          },
          {
            kind,
            label: `${VAR_LABEL[mode]}: ${text || 'da imagem'}`.slice(0, 50),
            charId: targetChar.id,
            lock: ks.faceLock ? { faceRef, prompt: facePrompt(id, { hair: mode === 'hair' ? text : undefined }, ks.style), reference } : undefined,
          },
        );
      } else {
        await submit(manualAux(req), { kind, label: ks.subject.trim().slice(0, 40) || KINDS.find((k) => k.id === kind)!.label });
      }
    } catch (e) {
      setMsg((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  /** carrega o sprite da ficha como base das Expressoes e marca o rosto; ignora respostas de uma escolha antiga */
  const baseReq = useRef(0);
  async function loadExprBase(id: string) {
    const ch = project.characters.find((c) => c.id === id);
    if (!ch?.identity?.refAssetId) return;
    const req = ++baseReq.current;
    setImg('expression', 'base', null);
    useGen.setState({ exprChar: '' });
    await act(async () => {
      const { url, hb } = await refSprite(ch);
      const f = await flattenOnWhite(url);
      const name = await comfy.upload(f.blob, 'sprite.png');
      if (req !== baseReq.current || useEditor.getState().projectName !== projectName) return;
      setImg('expression', 'base', { name, url, width: f.width, height: f.height });
      useGen.setState({ rect: hb.head, exprChar: id });
    });
  }
  async function chooseChar(id: string) {
    useGen.setState({ target: id });
    if (kind === 'expression') await loadExprBase(id);
  }

  // ---- usar resultados ----
  async function imageBlob(job: Job, im: OutImage): Promise<Blob> {
    const url = comfy.viewUrl(im);
    if (job.flipped[imgKey(im)]) return flipped(url);
    const res = await fetch(url);
    const blob = await res.blob();
    if (!res.ok || !blob.type.startsWith('image/')) throw new Error('Não consegui baixar a imagem do ComfyUI.');
    return blob;
  }
  async function saveAsset(job: Job, im: OutImage, name: string): Promise<string> {
    // cache por projeto (e espelhamento), e so vale se o asset ainda existe
    const key = savedKey(projectName, im, !!job.flipped[imgKey(im)]);
    const known = job.saved[key];
    if (known && useEditor.getState().project?.assets.some((a) => a.id === known)) return known;
    const blob = await imageBlob(job, im);
    const r = await store.uploadAsset(projectName, new File([blob], `${slug(name)}.png`, { type: 'image/png' }));
    // o projeto pode ter sido trocado durante o upload: nao registrar o arquivo no projeto errado
    if (useEditor.getState().projectName !== projectName) throw new Error(`O projeto mudou durante o envio; a imagem ficou só na pasta de "${project.meta.title}".`);
    const id = newId('asset');
    useEditor.getState().addAsset({ id, kind: r.kind, name, file: r.file });
    const cur = useGen.getState().jobs.find((j) => j.id === job.id);
    patchJob(job.id, { saved: { ...cur?.saved, [key]: id } });
    return id;
  }
  const act = async (fn: () => Promise<void>) => {
    try {
      await fn();
    } catch (e) {
      setMsg((e as Error).message);
    }
  };
  const onSave = (job: Job, im: OutImage) =>
    act(async () => {
      const name = (await askText('Nome do asset:', `${KINDS.find((k) => k.id === job.kind)!.label} ${job.label}`))?.trim();
      if (!name) return;
      await saveAsset(job, im, name);
      setMsg(`"${name}" salvo nos Assets.`);
    });
  const onNewChar = (job: Job, im: OutImage) =>
    act(async () => {
      const name = (await askText('Nome da nova personagem:', `Personagem ${project.characters.length + 1}`))?.trim();
      if (!name) return;
      const assetId = await saveAsset(job, im, `${name} normal`);
      const ex = newId('expr');
      const id = newId('char');
      const identity: CharacterIdentity | undefined = job.identity ? { ...job.identity, refAssetId: assetId } : undefined;
      useEditor.getState().upsertCharacter({ id, name, color: '#88aaff', expressions: [{ id: ex, name: 'normal', assetId }], defaultExpressionId: ex, identity });
      useGen.setState({ target: id });
      setMsg(`Personagem "${name}" criada${identity ? ' com a ficha de identidade' : ''}. Use as abas Expressões e Variação com ela.`);
    });
  const onAddExpr = (job: Job, im: OutImage) =>
    act(async () => {
      const cid = job.charId ?? target;
      const ch = useEditor.getState().project?.characters.find((c) => c.id === cid);
      if (!ch) throw new Error('Escolha a personagem alvo no topo dos resultados.');
      const exprName = (await askText(`Nome da expressão de ${ch.name}:`, job.kind === 'expression' ? job.label : job.label.split(' · ')[0]!.replace(/^\w+: /, '')))?.trim();
      if (!exprName) return;
      const assetId = await saveAsset(job, im, `${ch.name} ${exprName}`);
      const fresh = useEditor.getState().project?.characters.find((c) => c.id === ch.id) ?? ch;
      const existing = fresh.expressions.find((x) => x.name === exprName);
      const expressions = existing
        ? fresh.expressions.map((x) => (x.id === existing.id ? { ...x, assetId } : x))
        : [...fresh.expressions, { id: newId('expr'), name: exprName, assetId }];
      useEditor.getState().upsertCharacter({ ...fresh, expressions });
      setMsg(`Expressão "${exprName}" ${existing ? 'atualizada' : 'adicionada'} em ${ch.name}.`);
    });
  const toExpressions = (job: Job, im: OutImage) =>
    act(async () => {
      const url = comfy.viewUrl(im);
      const flip = !!job.flipped[imgKey(im)];
      const req = ++baseReq.current;
      const f = await flattenOnWhite(url, flip);
      const name = await comfy.upload(f.blob, im.filename);
      const px = await loadPixels(url);
      // outra escolha de base ou outro projeto durante os awaits: descarta
      if (req !== baseReq.current || useEditor.getState().projectName !== projectName) return;
      const hb = headBox(px.data, px.width, px.height);
      // previa na mesma orientacao do que vai para o ComfyUI
      setImg('expression', 'base', { name, url: flip ? URL.createObjectURL(f.blob) : url, width: f.width, height: f.height });
      if (hb) useGen.setState({ rect: flip ? { ...hb.head, x: 1 - hb.head.x - hb.head.w } : hb.head });
      // a ficha so vale se o sprite for da personagem; resultado sem personagem nao usa ficha
      useGen.setState(job.charId ? { target: job.charId, exprChar: job.charId } : { exprChar: '' });
      setSaved((s) => ({ ...s, kind: 'expression' }));
    });

  const kindInfo = KINDS.find((k) => k.id === kind)!;
  const exprCount = kind === 'expression' ? parseExpressions(ks.expressions).length : 1;
  const total = exprCount * ks.batch;
  const showManualAux = kind === 'character' || kind === 'scene' || kind === 'item';
  const charSelect = (
    <Field label="Personagem">
      <select value={target} onChange={(e) => void chooseChar(e.target.value)}>
        <option value="">(escolha)</option>
        {project.characters.map((c) => (
          <option key={c.id} value={c.id}>
            {c.name}
            {c.identity ? '' : ' (sem ficha)'}
          </option>
        ))}
      </select>
    </Field>
  );

  return (
    <div className={`gen-window ${docked ? 'docked' : ''}`}>
      <header className="gen-top">
        <strong>✦ Gerar com ComfyUI</strong>
        <nav className="gen-kinds">
          {KINDS.map((k) => (
            <button key={k.id} className={k.id === kind ? 'on' : ''} title={k.hint} onClick={() => {
              setSaved((s) => ({ ...s, kind: k.id }));
              if (k.id === 'expression' && target && exprChar !== target) void loadExprBase(target);
            }}>
              {k.label}
            </button>
          ))}
        </nav>
        <span className="grow" />
        <span className={`gen-status ${online ? 'ok' : 'off'}`} title={status?.config.url}>
          ● {online ? `ComfyUI ${status?.version ?? ''} · ${status?.gpu?.replace(/^cuda:\d+\s*/, '').split(':')[0] ?? ''} · ${GB(status?.vramFree)} livres` : status?.starting ? 'iniciando ComfyUI…' : 'ComfyUI offline'}
        </span>
        {!online && status?.canStart && (
          <button
            className="primary"
            disabled={status.starting}
            onClick={() =>
              void act(async () => {
                await comfy.start();
                setStatus({ ...status, starting: true });
                setMsg('Iniciando o ComfyUI numa janela própria. Pode levar 1 a 2 minutos.');
              })
            }
          >
            Iniciar ComfyUI
          </button>
        )}
        <button disabled={!online} title="Recarregar listas de modelos (depois de baixar modelos novos)" onClick={() => void loadModels(true)}>
          ↻ Modelos
        </button>
        <button className={showCfg ? 'on' : ''} title="Configurar conexão" onClick={() => setShowCfg((v) => !v)}>
          ⚙
        </button>
        {onToggleFullscreen && (
          <button title={docked ? 'Abrir em tela cheia' : 'Voltar para o painel'} onClick={onToggleFullscreen}>
            {docked ? '⤢ Tela cheia' : '↙ Acoplar'}
          </button>
        )}
        <button title="Fechar o gerador (o ComfyUI segue gerando; os resultados aparecem ao reabrir)" onClick={onClose}>✕</button>
      </header>
      {showCfg && status && <ConfigBar config={status.config} onSaved={(c) => setStatus({ ...status, config: c })} onError={setMsg} />}

      {status && !online && !status.starting && (
        <FudeEmpty kind="gerador-offline" compact>
          <b>O ComfyUI está desligado</b>
          <span>{status.canStart ? 'Clique em “Iniciar ComfyUI” acima. Leva 1 a 2 minutos.' : 'Abra o ComfyUI ou confira o endereço em ⚙.'}</span>
        </FudeEmpty>
      )}
      <div className="gen-body">
        <section className="gen-form">
          <small className="hint">{kindInfo.hint}</small>

          <Section title="Modelo">
            <Field label="Família">
              <select value={shared.family} onChange={(e) => setShared({ family: e.target.value as SharedState['family'] })}>
                <option value="sdxl">SDXL / Illustrious (checkpoint)</option>
                <option value="krea2">Krea 2 (modelo de difusão)</option>
              </select>
            </Field>
            {sdxl ? (
              <>
                <Field label="Checkpoint">
                  <Pick value={shared.checkpoint} list={models?.checkpoints} onChange={(v) => setShared({ checkpoint: v })} />
                </Field>
                <Field label="VAE">
                  <Pick value={shared.sdxlVae} list={models?.vaes} empty="(do checkpoint)" onChange={(v) => setShared({ sdxlVae: v })} />
                </Field>
              </>
            ) : (
              <>
                <Field label="Modelo">
                  <Pick value={shared.unet} list={models ? diffusionModels(models) : undefined} onChange={(v) => setShared({ unet: v })} />
                </Field>
                <Field label="Text encoder">
                  <Pick value={shared.textEncoder} list={models?.textEncoders} onChange={(v) => setShared({ textEncoder: v })} />
                </Field>
                <Field label="Tipo do encoder">
                  <Pick value={shared.clipType} list={models?.clipTypes} onChange={(v) => setShared({ clipType: v })} />
                </Field>
                <Field label="VAE">
                  <Pick value={shared.vae} list={models?.vaes} onChange={(v) => setShared({ vae: v })} />
                </Field>
              </>
            )}
          </Section>

          {kind === 'character' && (
            <Section title="Ficha da personagem">
              <small className="hint">Os traços de rosto e corpo ficam fixos em todas as variações. Seja específico: cores, marcas, lado (esquerdo/direito), tipo físico.</small>
              <IdentityFields value={ks.ident} onChange={(p) => setKs({ ident: { ...ks.ident, ...p } })} />
            </Section>
          )}

          {kind === 'expression' && (
            <Section title="Sprite base">
              {charSelect}
              {targetChar?.identity && exprChar === target && <small className="hint">Usando os traços do rosto da ficha de {targetChar.name}.</small>}
              <ImagePicker
                label="Sprite da personagem"
                value={img.base ?? null}
                disabled={!online}
                onStart={() => ++baseReq.current}
                onChange={(v, token) => {
                  // envio que comecou antes de outra escolha de base: descarta
                  if (token !== undefined && token !== baseReq.current) return;
                  const req = token ?? ++baseReq.current;
                  setImg('expression', 'base', v);
                  useGen.setState({ exprChar: v ? target : '' });
                  if (v)
                    void loadPixels(v.url).then((px) => {
                      if (req !== baseReq.current || useEditor.getState().projectName !== projectName) return;
                      const hb = headBox(px.data, px.width, px.height);
                      if (hb && hb.figure.w < 0.995) useGen.setState({ rect: hb.head });
                    });
                }}
                onError={setMsg}
              />
              {img.base && (
                <>
                  <small className="hint">O rosto é marcado sozinho em sprites com fundo transparente. Arraste para ajustar.</small>
                  <RectOnImage src={img.base.url} rect={rect} onChange={(r) => useGen.setState({ rect: r })} />
                </>
              )}
              <Field label="Expressões (nome: prompt, uma por linha)" col>
                <textarea rows={6} value={ks.expressions} onChange={(e) => setKs({ expressions: e.target.value })} />
              </Field>
              <Slider label="Força da mudança" value={ks.denoise} min={0.2} max={1} step={0.05} onChange={(v) => setKs({ denoise: v })} />
            </Section>
          )}

          {kind === 'variation' && (
            <Section title="Variação">
              {!sdxl && <div className="gen-msg">A Variação precisa da família SDXL (usa IPAdapter e ControlNet).</div>}
              {charSelect}
              {targetChar && <IdentityEditor ch={targetChar} />}
              <div className="row">
                {(['pose', 'outfit', 'hair'] as const).map((m) => (
                  <button key={m} className={ks.varMode === m ? 'on' : ''} onClick={() => setKs({ varMode: m })}>
                    {VAR_LABEL[m]}
                  </button>
                ))}
              </div>
              {ks.varMode === 'pose' && <ImagePicker label="Imagem com a pose" value={img.control ?? null} disabled={!online} onChange={(v) => setImg('variation', 'control', v)} onError={setMsg} />}
              <Field label={ks.varMode === 'pose' ? 'Descrição da pose' : ks.varMode === 'outfit' ? 'Nova roupa' : 'Novo penteado'} col>
                <input type="text" placeholder={VAR_PLACEHOLDER[ks.varMode]} value={ks.varText} onChange={(e) => setKs({ varText: e.target.value })} />
              </Field>
              <label className="inline" title="2ª passada só na cabeça com a referência do rosto: fixa olhos, marcas e detalhes">
                <input type="checkbox" checked={ks.faceLock} onChange={(e) => setKs({ faceLock: e.target.checked })} /> trava de rosto (recomendado)
              </label>
              <small className="hint">Roupa e penteado usam a pose do próprio sprite, para manter altura e proporções.</small>
            </Section>
          )}

          <Section title="Prompt">
            {kind !== 'variation' && (
              <Field label={kind === 'character' ? 'Extra (opcional)' : 'Descrição'} col>
                <textarea
                  rows={kind === 'character' ? 2 : 3}
                  placeholder={kind === 'scene' ? 'ex.: classroom at sunset, warm light' : kind === 'item' ? 'ex.: old brass key' : kind === 'character' ? 'ex.: gentle smile, holding a book' : 'ex.: silver hair, red eyes'}
                  value={ks.subject}
                  onChange={(e) => setKs({ subject: e.target.value })}
                />
              </Field>
            )}
            <Field
              label={
                <>
                  {kind === 'scene' || kind === 'item' ? 'Estilo do workflow' : 'Qualidade/estilo'}{' '}
                  <button className="link" onClick={() => setKs({ style: defaultStyle(kind, shared.family) })}>
                    padrão
                  </button>
                </>
              }
              col
            >
              <textarea rows={2} value={ks.style} onChange={(e) => setKs({ style: e.target.value })} />
            </Field>
            <Field label="Negativo" col>
              <textarea rows={2} value={shared.negative[shared.family]} onChange={(e) => setShared({ negative: { ...shared.negative, [shared.family]: e.target.value } })} />
            </Field>
            <Field label="Negativo deste workflow" col>
              <input type="text" value={ks.negativeExtra} onChange={(e) => setKs({ negativeExtra: e.target.value })} />
            </Field>
          </Section>

          <Section title="Tamanho e amostragem">
            {kind !== 'expression' && kind !== 'variation' && (
              <div className="gen-size">
                <input type="number" step={64} min={256} max={2048} value={ks.width} onChange={(e) => setKs({ width: Number(e.target.value) })} />×
                <input type="number" step={64} min={256} max={2048} value={ks.height} onChange={(e) => setKs({ height: Number(e.target.value) })} />
                {(
                  [
                    [832, 1216],
                    [1024, 1024],
                    [1344, 768],
                    [1216, 832],
                  ] as const
                ).map(([w, h]) => (
                  <button key={`${w}x${h}`} className={ks.width === w && ks.height === h ? 'on' : ''} onClick={() => setKs({ width: w, height: h })}>
                    {w}×{h}
                  </button>
                ))}
              </div>
            )}
            <div className="gen-grid">
              <Field label={kind === 'expression' ? 'Variações por expressão' : 'Imagens por vez'}>
                <input type="number" min={1} max={8} value={ks.batch} onChange={(e) => setKs({ batch: Math.max(1, Math.min(8, Number(e.target.value))) })} />
              </Field>
              <Field label="Passos">
                <input type="number" min={1} max={150} value={fam.steps} onChange={(e) => setFam({ steps: Number(e.target.value) })} />
              </Field>
              <Field label="CFG">
                <input type="number" min={0} max={30} step={0.5} value={fam.cfg} onChange={(e) => setFam({ cfg: Number(e.target.value) })} />
              </Field>
              <Field label="Sampler">
                <Pick value={fam.sampler} list={models?.samplers} onChange={(v) => setFam({ sampler: v })} />
              </Field>
              <Field label="Scheduler">
                <Pick value={fam.scheduler} list={models?.schedulers} onChange={(v) => setFam({ scheduler: v })} />
              </Field>
              <Field label="Seed">
                <span className="row nowrap">
                  <input type="number" min={0} disabled={shared.randomSeed} value={shared.seed} onChange={(e) => setShared({ seed: Number(e.target.value) })} />
                  <label className="inline" title="Seed aleatória a cada geração">
                    <input type="checkbox" checked={shared.randomSeed} onChange={(e) => setShared({ randomSeed: e.target.checked })} />
                    🎲
                  </label>
                </span>
              </Field>
            </div>
          </Section>

          <Section title="LoRAs">
            {shared.loras.map((l, i) => (
              <div key={i} className="row nowrap">
                <Pick value={l.name} list={models?.loras} empty="(escolha)" onChange={(v) => setShared({ loras: shared.loras.map((x, j) => (j === i ? { ...x, name: v } : x)) })} />
                <input
                  type="number"
                  step={0.05}
                  min={-2}
                  max={2}
                  className="num-s"
                  value={l.strength}
                  onChange={(e) => setShared({ loras: shared.loras.map((x, j) => (j === i ? { ...x, strength: Number(e.target.value) } : x)) })}
                />
                <button className="icon" onClick={() => setShared({ loras: shared.loras.filter((_, j) => j !== i) })}>
                  ✕
                </button>
              </div>
            ))}
            <button disabled={shared.loras.length >= 6} onClick={() => setShared({ loras: [...shared.loras, { name: '', strength: 0.8 }] })}>
              + LoRA
            </button>
          </Section>

          <Section title="Auxiliares">
            {showManualAux && (
              <>
                <Toggle label="ControlNet (pose / estrutura)" on={ks.controlOn} disabled={!sdxl || models?.features.controlnet === false} note={!sdxl ? 'só SDXL' : undefined} onChange={(v) => setKs({ controlOn: v })}>
                  <Field label="Tipo">
                    <select value={ks.controlType} onChange={(e) => setKs({ controlType: e.target.value as ControlType, controlModel: '' })}>
                      <option value="openpose">Pose (OpenPose)</option>
                      <option value="depth">Profundidade</option>
                      <option value="canny">Bordas (Canny)</option>
                      <option value="lineart">Lineart</option>
                      <option value="scribble">Rabisco</option>
                    </select>
                  </Field>
                  <ImagePicker label="Imagem de pose/estrutura" value={img.control ?? null} disabled={!online} onChange={(v) => setImg(kind, 'control', v)} onError={setMsg} />
                  <Field label="Modelo">
                    <Pick value={ks.controlModel} list={models?.controlnets} empty="(automático pelo tipo)" onChange={(v) => setKs({ controlModel: v })} />
                  </Field>
                  <Slider label="Força" value={ks.controlStrength} min={0} max={1.5} step={0.05} onChange={(v) => setKs({ controlStrength: v })} />
                  <Slider label="Até (% dos passos)" value={ks.controlEnd} min={0.1} max={1} step={0.05} onChange={(v) => setKs({ controlEnd: v })} />
                  <label className="inline" title="Desmarque se a imagem já for um mapa de pose/profundidade/linhas">
                    <input type="checkbox" checked={ks.preprocess} onChange={(e) => setKs({ preprocess: e.target.checked })} /> extrair da imagem (pré-processar)
                  </label>
                </Toggle>
                <Toggle label="Referência (IPAdapter)" on={ks.refOn} disabled={!sdxl || models?.features.ipadapter === false} note={!sdxl ? 'só SDXL' : undefined} onChange={(v) => setKs({ refOn: v })}>
                  <ImagePicker label="Imagem de referência" value={img.ref ?? null} disabled={!online} onChange={(v) => setImg(kind, 'ref', v)} onError={setMsg} />
                  <Slider label="Peso" value={ks.refWeight} min={0} max={1.5} step={0.05} onChange={(v) => setKs({ refWeight: v })} />
                </Toggle>
              </>
            )}
            {(showManualAux || kind === 'variation') && sdxl && (
              <div className="gen-grid">
                <Field label="IPAdapter">
                  <Pick value={shared.ipadapter} list={models?.ipadapters} onChange={(v) => setShared({ ipadapter: v, clipVision: models ? clipVisionFor(v, models.clipVisions) : shared.clipVision })} />
                </Field>
                <Field label="CLIP Vision">
                  <Pick value={shared.clipVision} list={models?.clipVisions} onChange={(v) => setShared({ clipVision: v })} />
                </Field>
              </div>
            )}
            <Toggle label="Remover fundo (PNG transparente)" on={ks.removeBg} disabled={models?.features.removeBg === false} onChange={(v) => setKs({ removeBg: v })}>
              <Field label="Modelo">
                <Pick value={shared.rembgModel} list={models?.rembgModels} onChange={(v) => setShared({ rembgModel: v })} />
              </Field>
            </Toggle>
            <Toggle label="Upscale" on={ks.upscale} disabled={!!models && !models.upscalers.length} onChange={(v) => setKs({ upscale: v })}>
              <Field label="Modelo">
                <Pick value={shared.upscaleModel} list={models?.upscalers} onChange={(v) => setShared({ upscaleModel: v })} />
              </Field>
            </Toggle>
          </Section>

          <div className="gen-go">
            <button className="primary wide" disabled={!online || !models || busy} onClick={() => void generate()}>
              {busy ? 'Enviando…' : `Gerar ${total} imagem${total > 1 ? 's' : ''}${kind === 'variation' && ks.faceLock ? ' (+ trava de rosto)' : ''}`}
            </button>
            {msg && <div className="gen-msg">{msg}</div>}
          </div>
        </section>

        <section className="gen-results">
          <div className="row">
            <strong>Resultados</strong>
            <span className="grow" />
            <label className="inline" title="Usada por “+ Expressão” quando o resultado não tem personagem">
              Personagem alvo:
              <select value={target} onChange={(e) => useGen.setState({ target: e.target.value })}>
                <option value="">(nenhuma)</option>
                {project.characters.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </label>
            <button disabled={!myJobs.length} onClick={() => useGen.setState((s) => ({ jobs: s.jobs.filter((j) => j.project !== projectName || j.state === 'pending' || j.state === 'running') }))}>
              Limpar
            </button>
          </div>
          {!myJobs.length && <div className="gen-empty">As imagens geradas aparecem aqui. Salve as boas no projeto, crie personagens ou adicione expressões.</div>}
          <div className="gen-jobs">
            {myJobs.map((j) => (
              <div key={j.id} className={`gen-job ${j.state} ${j.lockOf ? 'locked' : ''}`}>
                <div className="row">
                  <span className="gen-tag">{j.lockOf ? '🔒 ' : ''}{KINDS.find((k) => k.id === j.kind)?.label}</span>
                  <strong>{j.label}</strong>
                  <small className="muted">seed {j.req.seed}</small>
                  <span className="grow" />
                  <small className={j.state === 'error' || j.state === 'lost' ? 'warn' : 'muted'}>{j.info}</small>
                  {(j.state === 'pending' || j.state === 'running') && (
                    <button className="icon" title="Cancelar" onClick={() => void act(() => comfy.cancel(j.id).then(() => undefined))}>
                      ■
                    </button>
                  )}
                  {j.state === 'done' && (
                    <button className="icon" title="Reusar esta seed" onClick={() => setShared({ seed: j.req.seed, randomSeed: false })}>
                      📌
                    </button>
                  )}
                </div>
                <div className="gen-thumbs">
                  {j.images.map((im) => {
                    const url = comfy.viewUrl(im);
                    const flip = !!j.flipped[imgKey(im)];
                    const sid = j.saved[savedKey(projectName, im, flip)];
                    const isSaved = !!sid && project.assets.some((a) => a.id === sid);
                    const flipStyle = flip ? { transform: 'scaleX(-1)' } : undefined;
                    return (
                      <figure key={imgKey(im)} className="gen-thumb">
                        {j.crop ? (
                          <div className="gen-face" title="Rosto refeito — clique para ver o sprite inteiro" onClick={() => setZoom(url)} style={{ ...faceStyle(url, j.crop), ...flipStyle }} />
                        ) : (
                          <img src={url} alt="" style={flipStyle} onClick={() => setZoom(url)} title="Clique para ampliar" />
                        )}
                        <figcaption>
                          <button onClick={() => void onSave(j, im)} disabled={isSaved}>
                            {isSaved ? '✓ Salvo' : 'Salvar'}
                          </button>
                          {j.kind === 'character' && <button onClick={() => void onNewChar(j, im)}>Nova personagem</button>}
                          {(j.kind === 'character' || j.kind === 'expression' || j.kind === 'variation') && (
                            <>
                              <button disabled={!j.charId && !target} title={j.charId || target ? '' : 'Escolha a personagem alvo acima'} onClick={() => void onAddExpr(j, im)}>
                                + Expressão
                              </button>
                              <button title="Usar como sprite base na aba Expressões" onClick={() => void toExpressions(j, im)}>
                                → Expressões
                              </button>
                            </>
                          )}
                          {j.kind !== 'scene' && (
                            <button className={flip ? 'on' : ''} title="Espelhar (quando um detalhe assimétrico saiu do lado errado)" onClick={() => patchJob(j.id, { flipped: { ...j.flipped, [imgKey(im)]: !flip } })}>
                              ↔
                            </button>
                          )}
                        </figcaption>
                      </figure>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        </section>
      </div>
      {zoom && (
        <div className="gen-zoom" onClick={() => setZoom(null)}>
          <img src={zoom} alt="" />
        </div>
      )}
    </div>
  );
}

/** edita a ficha de identidade de uma personagem existente (vai para o projeto) */
function IdentityEditor({ ch }: { ch: Character }) {
  const project = useEditor((s) => s.project)!;
  const id = ch.identity ?? { sex: '1girl', face: '', body: '', hair: '', outfit: '', refAssetId: ch.expressions.find((x) => x.id === ch.defaultExpressionId)?.assetId ?? null };
  const put = (p: Partial<CharacterIdentity>) => useEditor.getState().upsertCharacter({ ...ch, identity: { ...id, ...p } });
  const imgs = project.assets.filter((a) => a.kind === 'image');
  return (
    <details className="gen-ficha" open={!ch.identity}>
      <summary>Ficha de {ch.name}{ch.identity ? '' : ' (preencha)'}</summary>
      <IdentityFields value={id} onChange={put} />
      <Field label="Sprite de referência">
        <select value={id.refAssetId ?? ''} onChange={(e) => put({ refAssetId: e.target.value || null })}>
          <option value="">(escolha)</option>
          {imgs.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
            </option>
          ))}
        </select>
      </Field>
    </details>
  );
}
