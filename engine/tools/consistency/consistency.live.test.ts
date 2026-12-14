// Bateria de consistencia de personagem (gera de verdade no ComfyUI; ~15-25 min).
//   $env:COMFY_CONSISTENCY='1'; npx vitest run tools/consistency
// Opcional: CONSIST_CHARS=rin,kael  CONSIST_STRATEGIES=S1-prompt,S3-noob-cabeca
// Saida: ../testes/consistencia/<data-hora>/ (imagens, manifest.json, folhas, relatorio.md)

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { facePrompt, identityPrompt } from '../../src/core/gen/identity';
import type { GenRequest } from '../../src/core/gen/workflow';
import type { ApiResponse } from '../../server/api';
import { createComfyApi } from '../../server/comfy';
import { CHARACTERS, EXPRESSIONS, NEGATIVE, POSES, QUALITY, type TestCharacter } from './characters';

const live = process.env.COMFY_CONSISTENCY === '1';
const PY = process.env.COMFY_PYTHON ?? 'D:/Comfy/scripts/venv/Scripts/python.exe';
const HELPER = path.resolve('tools/consistency/consist.py');

/** estrategias de referencia para pose/roupa/penteado */
interface Strategy {
  id: string;
  ref: null | { ipadapter: RegExp; clipVision: RegExp; image: 'full' | 'head' | 'face'; weight: number; end?: number };
  /** 2a passada: inpaint so na cabeca do resultado com a referencia do rosto base */
  faceLock?: { weight: number; denoise: number };
}
const STRATEGIES: Strategy[] = [
  { id: 'S1-prompt', ref: null },
  { id: 'S2-vith-inteiro', ref: { ipadapter: /vit-h/i, clipVision: /vit-h/i, image: 'full', weight: 0.7 } },
  { id: 'S3-noob-cabeca', ref: { ipadapter: /noob/i, clipVision: /vit-g/i, image: 'head', weight: 0.8 } },
  { id: 'S4-rosto-trava', ref: { ipadapter: /noob/i, clipVision: /vit-g/i, image: 'face', weight: 0.6, end: 0.7 }, faceLock: { weight: 0.8, denoise: 0.45 } },
];
/** CONSIST_REUSE=<pasta de rodada>: reaproveita imagens ja geradas e so gera o que falta */
const REUSE = process.env.CONSIST_REUSE;

const parse = (r: ApiResponse) => JSON.parse('body' in r ? r.body : '{}') as Record<string, unknown>;

describe.skipIf(!live)('consistência de personagem', () => {
  const api = createComfyApi(path.join(os.tmpdir(), 't3vn-consist.json'));
  const call = (method: string, p: string, body?: unknown, query = '') =>
    api({ method, path: p, query: new URLSearchParams(query), range: null, trusted: true, readBody: async () => (Buffer.isBuffer(body) ? body : Buffer.from(body === undefined ? '' : JSON.stringify(body))) });

  const run = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
  const OUT = REUSE ? path.resolve(REUSE) : path.resolve('..', 'testes', 'consistencia', run);
  type Entry = { char: string; strategy: string; category: string; variant: string; file: string; prompt: string };
  const manifestFile = path.join(OUT, 'manifest.json');
  const manifest: Entry[] = REUSE && fs.existsSync(manifestFile) ? (JSON.parse(fs.readFileSync(manifestFile, 'utf8')) as Entry[]) : [];

  let models: Record<string, string[]> = {};
  let ckpt = '';
  const base = (): Omit<GenRequest, 'prompt' | 'seed'> => ({
    family: 'sdxl', checkpoint: ckpt, unet: '', textEncoder: '', clipType: '', vae: '', negative: NEGATIVE,
    width: 832, height: 1216, batch: 1, steps: 24, cfg: 5.5, sampler: 'euler_ancestral', scheduler: 'normal',
    loras: [], control: null, reference: null, base: null, removeBg: { model: 'isnet-anime: anime illustrations' }, upscale: null, filenamePrefix: `T3VN/consist/${run}`,
  });

  async function upload(file: string): Promise<string> {
    const r = parse(await call('POST', '/upload', fs.readFileSync(file), `name=${path.basename(file)}`));
    if (typeof r.name !== 'string') throw new Error(`upload falhou: ${String(r.error)}`);
    return r.name;
  }

  async function gen(req: GenRequest, file: string): Promise<string> {
    if (REUSE && fs.existsSync(file)) return file;
    const g = await call('POST', '/generate', req);
    const gb = parse(g);
    if (g.status !== 200) throw new Error(`generate: ${String(gb.error)}`);
    for (let i = 0; i < 900; i++) {
      const job = parse(await call('GET', `/job/${gb.promptId as string}`));
      if (job.state === 'done') {
        const img = (job.images as Record<string, string>[])[0]!;
        const v = await call('GET', '/view', undefined, new URLSearchParams(img).toString());
        if (!('bytes' in v)) throw new Error('view falhou');
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, v.bytes);
        return file;
      }
      if (job.state === 'error' || job.state === 'lost') throw new Error(`job: ${String(job.error)}`);
      await new Promise((r) => setTimeout(r, 1000));
    }
    throw new Error('timeout');
  }

  function py(...args: string[]) {
    const r = spawnSync(PY, ['-s', HELPER, ...args], { encoding: 'utf8' });
    if (r.status !== 0) throw new Error(`python ${args[0]}: ${r.stderr.slice(-800)}`);
    return r.stdout;
  }

  const prompt = (c: TestCharacter, o: { hair?: string; outfit?: string; extra?: string } = {}) =>
    identityPrompt(ident(c), o, QUALITY);
  // mesmos prompts do app (core/gen/identity.ts)
  const ident = (c: TestCharacter) => ({ sex: c.sex, face: c.face, body: c.body, hair: c.hair, outfit: c.outfit, refAssetId: null });

  it('gera, varia e mede', async () => {
    const st = parse(await call('GET', '/status'));
    expect(st.online, 'ComfyUI precisa estar aberto').toBe(true);
    models = parse(await call('GET', '/models')) as unknown as Record<string, string[]>;
    ckpt = models.checkpoints!.find((c) => /wai/i.test(c)) ?? models.checkpoints![0]!;
    const cn = models.controlnets!.find((c) => /openpose/i.test(c))!;
    const onlyChars = process.env.CONSIST_CHARS?.split(',');
    const onlyStrat = process.env.CONSIST_STRATEGIES?.split(',');
    const chars = CHARACTERS.filter((c) => !onlyChars || onlyChars.includes(c.id));
    const strategies = STRATEGIES.filter((s) => !onlyStrat || onlyStrat.includes(s.id));
    fs.mkdirSync(OUT, { recursive: true });
    const add = (char: string, strategy: string, category: string, variant: string, file: string, p: string) => {
      const i = manifest.findIndex((m) => m.file === file);
      if (i >= 0) manifest.splice(i, 1);
      manifest.push({ char, strategy, category, variant, file, prompt: p });
      fs.writeFileSync(path.join(OUT, 'manifest.json'), JSON.stringify(manifest, null, 1));
    };

    // fontes de pose (corpo neutro), compartilhadas
    const poseSrc: Record<string, string> = {};
    for (const p of POSES) {
      const f = path.join(OUT, '_poses', `${p.id}.png`);
      await gen({ ...base(), removeBg: null, seed: 1000, prompt: `${QUALITY}, 1girl, solo, full body, plain grey clothes, ${p.tags}, simple background, white background` }, f);
      poseSrc[p.id] = await upload(f);
    }

    for (const c of chars) {
      const dir = path.join(OUT, c.id);
      const bp = prompt(c);
      const bfile = await gen({ ...base(), seed: 777, prompt: bp }, path.join(dir, 'base.png'));
      add(c.id, 'base', 'base', 'base', bfile, bp);
      const headF = path.join(dir, '_cabeca.png');
      const whiteF = path.join(dir, '_base-branco.png');
      const metaF = path.join(dir, '_meta.json');
      py('crop', bfile, headF, whiteF, metaF);
      const meta = JSON.parse(fs.readFileSync(metaF, 'utf8')) as { headNorm: { x: number; y: number; w: number; h: number } };
      const baseUp = await upload(whiteF);
      const headUp = await upload(headF);
      const faceUp = await upload(headF.replace('.png', '-rosto.png'));

      // expressoes: inpaint so na cabeca (igual a aba Expressões do app)
      const mask = path.join(dir, '_mascara.png');
      py('mask', whiteF, mask, JSON.stringify(meta.headNorm));
      const maskUp = await upload(mask);
      for (const e of EXPRESSIONS) {
        const p = facePrompt(ident(c), { extra: e.tags }, QUALITY);
        const f = await gen({ ...base(), seed: 777, prompt: p, base: { image: baseUp, mask: maskUp, denoise: 0.55 } }, path.join(dir, `expr-${e.id}.png`));
        add(c.id, 'inpaint', 'expression', e.id, f, p);
      }

      for (const s of strategies) {
        const reference: GenRequest['reference'] = s.ref
          ? {
              image: s.ref.image === 'head' ? headUp : s.ref.image === 'face' ? faceUp : baseUp,
              ipadapter: models.ipadapters!.find((x) => s.ref!.ipadapter.test(x))!,
              clipVision: models.clipVisions!.find((x) => s.ref!.clipVision.test(x))!,
              weight: s.ref.weight,
              end: s.ref.end,
            }
          : null;
        const variant = async (category: string, id: string, p: string, controlImage: string, strength: number, end: number, hair?: string) => {
          const final = path.join(dir, `${s.id}-${category}-${id}.png`);
          const f1 = await gen(
            { ...base(), seed: 4242, prompt: p, reference, control: { type: 'openpose', image: controlImage, model: cn, strength, end, preprocess: true } },
            s.faceLock ? path.join(dir, `_p1-${s.id}-${category}-${id}.png`) : final,
          );
          if (s.faceLock && reference) {
            const pre = path.join(dir, `_p1-${s.id}-${category}-${id}`);
            py('crop', f1, `${pre}-cab.png`, `${pre}-branco.png`, `${pre}-meta.json`);
            const m = JSON.parse(fs.readFileSync(`${pre}-meta.json`, 'utf8')) as { headNorm: object };
            py('mask', `${pre}-branco.png`, `${pre}-mascara.png`, JSON.stringify(m.headNorm));
            const fp = facePrompt(ident(c), { hair }, QUALITY);
            await gen(
              {
                ...base(),
                seed: 4243,
                prompt: fp,
                reference: { ...reference, image: faceUp, weight: s.faceLock.weight, end: 1 },
                base: { image: await upload(`${pre}-branco.png`), mask: await upload(`${pre}-mascara.png`), denoise: s.faceLock.denoise },
              },
              final,
            );
          }
          add(c.id, s.id, category, id, final, p);
        };
        for (const p of POSES) await variant('pose', p.id, prompt(c, { extra: p.tags }), poseSrc[p.id]!, 0.85, 0.8);
        // roupa/penteado: pose do proprio sprite base mantem proporcoes e tamanho
        for (const o of c.outfits) await variant('outfit', o.id, prompt(c, { outfit: o.tags }), baseUp, 0.7, 0.6);
        for (const h of c.hairs) await variant('hair', h.id, prompt(c, { hair: h.tags }), baseUp, 0.7, 0.6, h.tags);
      }
    }

    py('report', OUT);
    console.log(`RELATORIO: ${path.join(OUT, 'relatorio.md')}`);
  }, 4 * 3600_000);
});
