import { cpSync, existsSync, mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import * as esbuild from 'esbuild';

const root = process.cwd();
const dist = join(root, 'dist');
const watch = process.argv.includes('--watch');

function copyStaticAssets() {
  mkdirSync(dist, { recursive: true });
  mkdirSync(join(dist, 'wasm'), { recursive: true });

  cpSync(join(root, 'manifest.json'), join(dist, 'manifest.json'));
  cpSync(join(root, 'public'), dist, { recursive: true });
  cpSync(join(root, 'src', 'content', 'content.css'), join(dist, 'content.css'));

  // Bundle local ONNX Runtime Web WASM binaries required by @huggingface/transformers v4 under MV3 CSP
  const ortDist = join(root, 'node_modules', 'onnxruntime-web', 'dist');
  const wasmFiles = [
    'ort-wasm-simd-threaded.asyncify.mjs',
    'ort-wasm-simd-threaded.asyncify.wasm',
  ];

  for (const file of wasmFiles) {
    const src = join(ortDist, file);
    if (!existsSync(src)) {
      throw new Error(`Missing required ONNX Runtime asset: ${src}`);
    }
    cpSync(src, join(dist, 'wasm', file));
  }
}

const commonOptions = {
  bundle: true,
  platform: 'browser',
  target: ['chrome120'],
  sourcemap: watch,
  minify: !watch,
  logLevel: 'info',
};

const esmConfigs = [
  { entryPoints: ['src/background/index.ts'], outfile: 'dist/background.js', format: 'esm' },
  { entryPoints: ['src/offscreen/index.ts'], outfile: 'dist/offscreen.js', format: 'esm' },
  { entryPoints: ['src/popup/index.ts'], outfile: 'dist/popup.js', format: 'esm' },
  { entryPoints: ['src/options/index.ts'], outfile: 'dist/options.js', format: 'esm' },
];

// Content scripts in MV3 work most reliably as self-contained IIFE bundles
const iifeConfigs = [
  { entryPoints: ['src/content/index.ts'], outfile: 'dist/content.js', format: 'iife' },
];

async function run() {
  if (!watch && existsSync(dist)) {
    rmSync(dist, { recursive: true, force: true });
  }
  copyStaticAssets();

  const allConfigs = [...esmConfigs, ...iifeConfigs].map((cfg) => ({
    ...commonOptions,
    ...cfg,
  }));

  if (watch) {
    const contexts = await Promise.all(allConfigs.map((cfg) => esbuild.context(cfg)));
    await Promise.all(contexts.map((ctx) => ctx.watch()));
    console.log('Watching CalmWeb sources...');
  } else {
    await Promise.all(allConfigs.map((cfg) => esbuild.build(cfg)));
    console.log('CalmWeb extension built to dist/');
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
