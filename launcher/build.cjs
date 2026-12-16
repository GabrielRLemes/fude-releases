'use strict';
function bundle(outdir, origin = '') {
  require('esbuild').buildSync({
    entryPoints: ['main.cjs', 'preload.cjs'], outdir,
    bundle: true, platform: 'node', target: 'node22', external: ['electron', 'original-fs'],
    outExtension: { '.js': '.cjs' }, minifySyntax: true,
    define: { __TEST_ORIGIN__: JSON.stringify(origin) },
  });
}
if (require.main === module) bundle('dist');
module.exports = bundle;
