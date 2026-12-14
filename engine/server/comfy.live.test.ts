// Teste ao vivo contra um ComfyUI rodando. So roda com COMFY_LIVE=1 (gera uma imagem pequena de verdade).
//   $env:COMFY_LIVE='1'; npx vitest run server/comfy.live.test.ts

import os from 'node:os';
import path from 'node:path';
import type { GenRequest } from '../src/core/gen/workflow';
import type { ApiResponse } from './api';
import { createComfyApi } from './comfy';

const live = process.env.COMFY_LIVE === '1';
const call = (api: ReturnType<typeof createComfyApi>, method: string, p: string, body?: unknown, query = '') =>
  api({
    method,
    path: p,
    query: new URLSearchParams(query),
    range: null,
    trusted: true,
    readBody: async () => Buffer.from(body === undefined ? '' : body instanceof Buffer ? body : JSON.stringify(body)),
  });
const parse = (r: ApiResponse) => JSON.parse('body' in r ? r.body : '{}') as Record<string, unknown>;

describe.skipIf(!live)('ComfyUI ao vivo', () => {
  const api = createComfyApi(path.join(os.tmpdir(), 't3vn-comfy-live.json'));

  it('status, modelos e uma geracao SDXL com fundo removido', async () => {
    const st = parse(await call(api, 'GET', '/status'));
    expect(st.online).toBe(true);
    const models = parse(await call(api, 'GET', '/models')) as { checkpoints: string[]; rembgModels: string[] };
    const ck = models.checkpoints.find((c) => /wai|nova/i.test(c)) ?? models.checkpoints[0]!;
    const req: GenRequest = {
      family: 'sdxl', checkpoint: ck, unet: '', textEncoder: '', clipType: '', vae: '',
      prompt: 'masterpiece, best quality, 1girl, solo, full body, standing, simple background, white background',
      negative: 'lowres, bad anatomy', width: 768, height: 1024, batch: 1, steps: 14, cfg: 5.5,
      sampler: 'euler_ancestral', scheduler: 'normal', seed: 123, loras: [], control: null, reference: null, base: null,
      removeBg: { model: 'isnet-anime: anime illustrations' }, upscale: null, filenamePrefix: 'T3VN/teste',
    };
    const g = await call(api, 'POST', '/generate', req);
    const gb = parse(g);
    expect(g.status, String(gb.error)).toBe(200);
    const id = gb.promptId as string;
    let job: Record<string, unknown> = {};
    for (let i = 0; i < 240; i++) {
      job = parse(await call(api, 'GET', `/job/${id}`));
      if (job.state === 'done' || job.state === 'error' || job.state === 'lost') break;
      await new Promise((r) => setTimeout(r, 1000));
    }
    expect(job.state, String(job.error)).toBe('done');
    const img = (job.images as { filename: string; subfolder: string; type: string }[])[0]!;
    const v = await call(api, 'GET', '/view', undefined, new URLSearchParams(img).toString());
    expect(v.status).toBe(200);
    expect('bytes' in v && v.bytes.length > 1000).toBe(true);
    // PNG RGBA (color type 6 no IHDR) = fundo transparente
    if ('bytes' in v) expect(v.bytes[25]).toBe(6);
    lastImage = Buffer.from((v as { bytes: Uint8Array }).bytes);
    ckpt = ck;
  }, 300_000);

  let lastImage: Buffer | null = null;
  let ckpt = '';
  const waitJob = async (id: string) => {
    let job: Record<string, unknown> = {};
    for (let i = 0; i < 600; i++) {
      job = parse(await call(api, 'GET', `/job/${id}`));
      if (job.state === 'done' || job.state === 'error' || job.state === 'lost') break;
      await new Promise((r) => setTimeout(r, 1000));
    }
    return job;
  };

  it('pose: ControlNet openpose (DWPose) + IPAdapter', async () => {
    expect(lastImage).not.toBeNull();
    const up = parse(await call(api, 'POST', '/upload', lastImage!, 'name=ref.png'));
    expect(typeof up.name).toBe('string');
    const models = parse(await call(api, 'GET', '/models')) as { controlnets: string[]; ipadapters: string[]; clipVisions: string[] };
    const req: GenRequest = {
      family: 'sdxl', checkpoint: ckpt, unet: '', textEncoder: '', clipType: '', vae: '',
      prompt: 'masterpiece, best quality, 1girl, solo, full body, waving, simple background, white background',
      negative: 'lowres', width: 768, height: 1024, batch: 1, steps: 14, cfg: 5.5, sampler: 'euler_ancestral', scheduler: 'normal', seed: 5,
      loras: [],
      control: { type: 'openpose', image: up.name as string, model: models.controlnets.find((c) => /openpose/i.test(c))!, strength: 0.85, end: 0.8, preprocess: true },
      reference: { image: up.name as string, ipadapter: models.ipadapters.find((c) => /vit-h/i.test(c))!, clipVision: models.clipVisions.find((c) => /vit-h/i.test(c))!, weight: 0.7 },
      base: null, removeBg: null, upscale: null, filenamePrefix: 'T3VN/teste-pose',
    };
    const g = await call(api, 'POST', '/generate', req);
    expect(g.status, String(parse(g).error)).toBe(200);
    const job = await waitJob(parse(g).promptId as string);
    expect(job.state, String(job.error)).toBe('done');
  }, 600_000);

  it.skipIf(process.env.COMFY_LIVE_KREA !== '1')('cenario com Krea2', async () => {
    const models = parse(await call(api, 'GET', '/models')) as { unets: string[]; textEncoders: string[]; vaes: string[] };
    const req: GenRequest = {
      family: 'krea2', checkpoint: '', unet: models.unets.find((u) => /krea/i.test(u) && !/^lora/i.test(u))!, textEncoder: models.textEncoders[0]!, clipType: 'krea2',
      vae: models.vaes.find((v) => /qwen/i.test(v))!,
      prompt: 'Wide establishing shot of an empty classroom at sunset, no people, detailed anime visual novel background art',
      negative: 'low quality', width: 1024, height: 576, batch: 1, steps: 12, cfg: 3.5, sampler: 'euler', scheduler: 'beta', seed: 9,
      loras: [], control: null, reference: null, base: null, removeBg: null, upscale: null, filenamePrefix: 'T3VN/teste-krea',
    };
    const g = await call(api, 'POST', '/generate', req);
    expect(g.status, String(parse(g).error)).toBe(200);
    const job = await waitJob(parse(g).promptId as string);
    expect(job.state, String(job.error)).toBe('done');
  }, 900_000);
});
