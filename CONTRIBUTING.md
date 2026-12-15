# Contributing to CalmWeb

Thanks for helping build a calmer web! CalmWeb is intentionally kept small, clean, and easy to read.

## Local Development

```bash
git clone https://github.com/musabgultekin/calmweb.git
cd calmweb
npm install
npm run build
```

Load the built `dist/` folder in any Chromium browser (`chrome://extensions` -> Enable **Developer mode** -> **Load unpacked** -> select `dist/`).

For live rebuilds while editing:

```bash
npm run dev
```

Run tests and typechecking before opening a pull request:

```bash
npm run typecheck
npm test
npm run build
```

## Where Things Live

- `src/decision/prompts.ts` — System One typed question specs (`noul`, `score`, `choice`) and decision calibration
- `src/decision/providers/` — Pluggable decision backends (`local-browser.ts`, `system-one-api.ts`, `openai-compatible.ts`)
- `src/offscreen/index.ts` — Chrome MV3 offscreen document hosting local WebGPU / WASM inference
- `src/content/extractor.ts` — Semantic DOM extraction for posts, links, images, and videos
- `src/content/overlay.ts` — Non-invasive Shadow DOM blur / hide / replace overlays
- `src/popup/` & `src/options/` — Extension UI and Live Decision Sandbox

## Ideas Welcome

- Better semantic card selectors for additional websites
- New local ONNX System One decision model presets
- Improved visual prompt calibration for CLIP / SigLIP2
- Accessibility improvements and keyboard shortcuts
