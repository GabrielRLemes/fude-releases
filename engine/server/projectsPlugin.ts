// Plugin de middleware do Vite: adaptador http da API de projetos (server/api.ts). D11 + R1.10.

import fs from 'node:fs';
import type { IncomingMessage } from 'node:http';
import type { Plugin } from 'vite';
import path from 'node:path';
import { createProjectsApi } from './api';
import { isTrustedWrite, SafeFsError } from './fsSafe';

function readBody(req: IncomingMessage, limit: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (c: Buffer) => {
      size += c.length;
      if (size > limit) {
        reject(new SafeFsError(413, 'Corpo grande demais.'));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

export function projectsPlugin(projectsRoot: string, hasGenerator: boolean): Plugin {
  return {
    name: 'vn-projects-api',
    async configureServer(server) {
      const logErr = (m: string) => server.config.logger.error(m);
      const api = createProjectsApi(process.env.VN_PROJECTS_DIR || projectsRoot, logErr);
      const mount = (prefix: string, handler: typeof api) =>
        server.middlewares.use(prefix, async (req, res) => {
        const url = new URL(req.url ?? '/', 'http://127.0.0.1');
        const r = await handler({
          method: req.method ?? 'GET',
          path: url.pathname,
          query: url.searchParams,
          range: typeof req.headers.range === 'string' ? req.headers.range : null,
          trusted: isTrustedWrite(req.headers),
          readBody: (limit) => readBody(req, limit),
        });
        res.statusCode = r.status;
        for (const [k, v] of Object.entries(r.headers)) res.setHeader(k, v);
        if ('file' in r) fs.createReadStream(r.file.path, { start: r.file.start, end: r.file.end }).pipe(res);
        else if ('bytes' in r) res.end(Buffer.from(r.bytes));
        else res.end(r.body);
      });
      mount('/api/projects', api);
      if (hasGenerator) {
        const { createComfyApi } = await import('./comfy');
        mount('/api/comfy', createComfyApi(path.join(projectsRoot, '..', '.comfy-config.json'), logErr));
      }
      // O fallback da SPA devolveria index.html com status 200 para APIs ausentes.
      server.middlewares.use('/api', (_req, res) => {
        res.statusCode = 404;
        res.end();
      });
    },
  };
}
