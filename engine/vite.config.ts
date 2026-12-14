import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import { projectsPlugin } from './server/projectsPlugin';
import { edition } from './tools/edition';

// projects/ fica FORA da raiz do Vite (R1.10): D:\T3_VisualNovel_Studio\projects
const projectsRoot = fileURLToPath(new URL('../projects', import.meta.url));

export default defineConfig({
  define: { 'import.meta.env.VITE_FUDE_EDITION': JSON.stringify(edition) },
  plugins: [react(), projectsPlugin(projectsRoot, edition === 'full')],
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: false,
    fs: { deny: ['.env', '.env.*', '*.{crt,pem}', '**/projects/**'] },
  },
  test: {
    globals: true,
    environment: 'node',
    include: ['src/**/*.test.ts', 'server/**/*.test.ts', 'tools/**/*.test.ts'],
  },
});
