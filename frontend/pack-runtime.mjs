// Packs the WebAssembly runtime of the table network after every `pnpm install`. The web server
// does not compress it, so the app unpacks it itself, see `vision/net-runtime.ts`.
import {mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import {gzipSync} from 'node:zlib';

const at = (path) => new URL(path, import.meta.url);
const runtime = at('node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.wasm');
const {version} = JSON.parse(readFileSync(at('node_modules/onnxruntime-web/package.json'), 'utf8'));
// Devices keep the runtime under this address, so another version needs another one.
if (!readFileSync(at('src/app/vision/net-runtime.ts'), 'utf8').includes(`runtime.bin?v=${version}'`))
  throw new Error(`RUNTIME in net-runtime.ts must name version ${version} of onnxruntime-web`);
mkdirSync(at('public/ort/'), {recursive: true});
writeFileSync(at('public/ort/runtime.bin'), gzipSync(readFileSync(runtime), {level: 9}));
