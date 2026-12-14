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
