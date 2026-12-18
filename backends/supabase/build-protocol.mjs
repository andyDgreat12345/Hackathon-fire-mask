import {build} from 'esbuild';
import {fileURLToPath} from 'node:url';
import {dirname, resolve} from 'node:path';
const here = dirname(fileURLToPath(import.meta.url));
await build({
  entryPoints: [resolve(here, 'protocol-entry.ts')],
  outfile: resolve(here, 'functions/firemask-device/protocol.mjs'),
  bundle: true, platform: 'neutral', format: 'esm', target: 'es2022',
  banner: {js: '// Generated from the shared Firemask protocol. Run backends/supabase/build-protocol.mjs to update.'},
  logLevel: 'silent',
});
console.log('Supabase shared protocol bundle built.');
