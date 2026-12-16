import { createEmptyProject } from '../src/core/demo';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createProjectsApi, parseRange, type ApiRequest } from './api';

describe('parseRange', () => {
  it('intervalos validos e invalidos', () => {
    expect(parseRange(null, 100)).toBeNull();
    expect(parseRange('bytes=0-9', 100)).toEqual({ start: 0, end: 9 });
    expect(parseRange('bytes=90-', 100)).toEqual({ start: 90, end: 99 });
    expect(parseRange('bytes=-10', 100)).toEqual({ start: 90, end: 99 });
    expect(parseRange('bytes=50-999', 100)).toEqual({ start: 50, end: 99 });
    expect(parseRange('bytes=100-', 100)).toBe('invalid');
    expect(parseRange('bytes=9-3', 100)).toBe('invalid');
    expect(parseRange('bytes=-0', 100)).toBe('invalid');
    expect(parseRange('bytes=0-1,5-6', 100)).toBeNull();
  });
});

describe('createProjectsApi', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vnapi-'));
  afterAll(() => fs.rmSync(root, { recursive: true, force: true }));
  const api = createProjectsApi(root, () => undefined);
  const req = (p: Partial<ApiRequest>): ApiRequest => ({
    method: 'GET',
    path: '/',
    query: new URLSearchParams(),
    range: null,
    trusted: true,
    readBody: async () => Buffer.alloc(0),
    ...p,
  });

  it('lista arquivos regulares sem seguir links e recusa projetos desconhecidos', async () => {
    const created = await api(req({ method: 'POST', path: '/create', query: new URLSearchParams({ name: 'lista' }),
      readBody: async () => Buffer.from(JSON.stringify(createEmptyProject())) }));
    const ref = JSON.parse((created as { body: string }).body);
    const dir = path.join(root, 'lista', 'assets');
    const list = () => api(req({ path: `/${ref}/assets`, trusted: false }));
    fs.rmdirSync(dir);
    expect(await list()).toMatchObject({ status: 200, body: JSON.stringify({ files: [] }) });
    fs.writeFileSync(dir, 'não é uma pasta');
    expect((await list()).status).toBe(500);
    fs.unlinkSync(dir);
    fs.mkdirSync(path.join(root, 'pasta-externa'));
    fs.symlinkSync(path.join(root, 'pasta-externa'), dir, 'junction');
    expect((await list()).status).toBe(400);
    fs.unlinkSync(dir);
    fs.mkdirSync(dir);
    fs.mkdirSync(path.join(dir, 'sub'));
    fs.writeFileSync(path.join(dir, 'a.png'), '');
    fs.writeFileSync(path.join(root, 'externo'), '');
    fs.linkSync(path.join(root, 'externo'), path.join(dir, 'link.png'));
    expect(await list()).toMatchObject({ status: 200, body: JSON.stringify({ files: ['a.png'] }) });
    expect((await api(req({ path: '/..%2Flista/assets' }))).status).toBe(404);
    expect((await api(req({ path: '/desconhecido/assets' }))).status).toBe(404);
    fs.unlinkSync(path.join(dir, 'link.png'));
    fs.unlinkSync(path.join(root, 'lista', 'projeto.json'));
    expect((await list()).status).toBe(404);
  });

  it('write sem confianca = 403; asset com Range = 206', async () => {
    expect((await api(req({ method: 'PUT', path: '/p1', trusted: false }))).status).toBe(403);
    const body = Buffer.from(JSON.stringify(createEmptyProject()));
    const created = await api(req({ method: 'POST', path: '/create', query: new URLSearchParams({ name: 'p1' }), readBody: async () => body }));
    expect(created.status).toBe(200);
    const ref = JSON.parse((created as { body: string }).body);
    expect((await api(req({ method: 'POST', path: '/' + ref + '/load', trusted: false }))).status).toBe(403);
    expect((await api(req({ method: 'POST', path: '/' + ref + '/load' }))).status).toBe(200);
    expect((await api(req({ method: 'PUT', path: '/' + ref, readBody: async () => body }))).status).toBe(200);
    const up = await api(req({ method: 'POST', path: '/' + ref + '/assets', query: new URLSearchParams({ name: 'a.ogg' }), readBody: async () => Buffer.alloc(1000, 7) }));
    expect(up.status).toBe(200);
    const file = JSON.parse((up as { body: string }).body).file as string;
    const part = await api(req({ path: `/${ref}/assets/${file}`, range: 'bytes=100-199' }));
    expect(part.status).toBe(206);
    expect(part.headers['Content-Range']).toBe('bytes 100-199/1000');
    expect(part.headers['Content-Type']).toBe('audio/ogg');
    expect(part.headers['X-Content-Type-Options']).toBe('nosniff');
    expect((await api(req({ path: `/${ref}/assets/${file}`, range: 'bytes=5000-' }))).status).toBe(416);
    const full = await api(req({ path: `/${ref}/assets/${file}` }));
    expect(full.status).toBe(200);
    expect(full.headers['Accept-Ranges']).toBe('bytes');
    expect((await api(req({ path: '/%E0%A4%A' }))).status).toBe(400);
  });
});
