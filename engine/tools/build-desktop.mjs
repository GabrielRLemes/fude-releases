import { writeFile } from 'node:fs/promises';
import { build } from 'esbuild';
import { edition } from './edition.ts';

await build({
  entryPoints: ['electron/main.ts', 'electron/preload.ts'],
  bundle: true,
  minifySyntax: edition === 'lite',
  platform: 'node',
  format: 'cjs',
  target: 'node22',
  external: ['electron'],
  outdir: 'dist-electron',
  outExtension: { '.js': '.cjs' },
  define: { __HAS_GENERATOR__: String(edition === 'full') },
});
await writeFile('dist-electron/edition.json', JSON.stringify({ edition }));

if (process.argv.includes('--dist')) {
  const { build: pack, Platform } = await import('electron-builder');
  await pack({
    targets: Platform.WINDOWS.createTarget(),
    publish: 'never',
    config: {
      directories: { output: `release/${edition}` },
      nsis: { artifactName: 'Fude-VN-Engine-' + (edition === 'lite' ? 'Lite-' : '') + 'Setup-${version}.exe' },
    },
  });
}
