// lanes.mjs 入力.json 出力.json
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';

const here = fileURLToPath(new URL('.', import.meta.url));
const out = here + '../../.route/lanes';
await build({ configFile: false, assetsInclude: ['**/*.bin'], logLevel: 'error', build: { ssr: here + 'lanes.ts', outDir: out, emptyOutDir: true, rollupOptions: { output: { entryFileNames: 'lanes.mjs' } } } });
const r = spawnSync(process.execPath, [out + '/lanes.mjs', ...process.argv.slice(2)], { stdio: 'inherit' });
process.exit(r.status ?? 1);
