<p align="center">
  <img src="public/icons/icon.svg" width="76" height="76" alt="CalmWeb logo" />
</p>

<h1 align="center">CalmWeb</h1>

<p align="center">
  <strong>An open-source Chromium extension powered by System One decision models to shield your emotional wellbeing on the web.</strong>
</p>

<p align="center">
  <a href="#why-a-decision-model">Why Decision Models?</a> ·
  <a href="#quick-start">Quick Start</a> ·
  <a href="#supported-models--apis">Supported Models &amp; APIs</a> ·
  <a href="#how-it-works">How It Works</a> ·
  <a href="#privacy">Privacy</a>
</p>

---

The modern web is optimized to hijack your nervous system with ragebait, doomscrolling, outrage loops, and manufactured despair. Traditional content blockers rely on brittle keyword blacklists that break constantly—blocking a constructive discussion about *"solving anger in games"* while letting subtle ragebait slip right through.

**CalmWeb** replaces keyword rules with a **System One decision model** running locally in your browser (or via external Decision APIs like **Google Gemini Decision 2**, **TypeSafe AI's Jev**, or a self-hosted **jevos** server). Visible text, links, images, and videos are evaluated in a single forward pass—and flagged content is gently **blurred** (click to reveal), **hidden**, or **replaced** with a calm card.

<p align="center">
  <img src="docs/screenshots/demo-blur.png" width="49%" alt="CalmWeb blur shield with reveal pill" />
  <img src="docs/screenshots/demo-replace.png" width="49%" alt="CalmWeb replace mode with calming cards" />
</p>

---

## Why a Decision Model?

Instead of keyword matching—or asking a slow generative LLM to write prose and parsing fragile JSON—**System One decision models** take a piece of content (`state`) plus **typed questions** and return calibrated probabilities in **one single forward pass** (~115ms locally on WebGPU):

```text
state: "UNBELIEVABLE! Everyone who disagrees is ruining society! Share this right now..."

questions (evaluated in parallel):
  1. noul   -> Does this provoke strong negative emotions?           (0.0 .. 1.0)
  2. score  -> Negativity intensity across a 4-level rubric          (0.0 .. 1.0)
  3. choice -> [ragebait, anger, frustration, sadness, fear,
                disgust, hopelessness, safe]                         (calibrated distribution)
```

Because `safe` competes directly against the emotion categories and all three primitives are calibrated together, constructive criticism, technical discussions, and positive stories stay untouched while genuine ragebait and doomism are cleanly shielded.

<p align="center">
  <img src="docs/screenshots/options-sandbox.png" width="78%" alt="CalmWeb Live Decision Sandbox showing noul, score, and choice probabilities" />
</p>

---

## Features

- **Local-First System One Inference (Default):** Runs `kev-0.6b` (via [`open-jev`](https://github.com/nico-martin/open-jev) & Transformers.js) directly in your browser using **WebGPU** with automatic **WebAssembly** fallback. Zero accounts, zero API keys, zero data leaving your machine.
- **Pluggable Decision Backends:** Switch anytime between multiple local ONNX models, **Google Gemini Decision 2** (`/v1beta/decisions`, native multimodal, 0 output tokens), **TypeSafe AI Jev** (`/v1/systemone`), **OpenRouter System One**, self-hosted local **`jevos`**, or any **OpenAI-compatible** endpoint (Ollama, LM Studio, OpenAI, Groq).
- **Multi-Content Coverage:** Scans visible posts, articles, comments, links, images (alt text, captions, plus optional local **CLIP / SigLIP2** vision, **Gemini Decision 2** native multimodal images, or **Jev** multimodal image analysis), and videos (titles, captions, thumbnails/frames).
- **Non-Invasive Treatments:** Choose **Blur** (frosted glass pill with category, confidence %, and one-click *Reveal* / *Re-shield*), **Hide**, or **Replace** (calming quotes, custom message, or minimal banner). Rendered in an isolated Shadow DOM overlay layer—never breaks React/Vue/Next.js page layouts.
- **Fully Configurable Emotions:** Customize all 7 built-in emotional categories (*Ragebait & Provocation, Anger & Hatred, Frustration & Toxicity, Depression & Sadness, Fear & Doomscrolling, Disgust & Contempt, Hopelessness & Despair*), tune per-category thresholds, or **add your own zero-shot categories** (e.g., *Political Conflict*, *Spoilers*).
- **Built-in Live Decision Sandbox:** Paste any post or drop an image in Settings to inspect the exact `noul`, `score`, and `choice` probabilities before browsing.

<p align="center">
  <img src="docs/screenshots/popup.png" width="290" alt="CalmWeb toolbar popup" />
</p>

---

## Quick Start

### 1. Build from Source

Requires **Node.js 20+**.

```bash
git clone https://github.com/musabgultekin/calmweb.git
cd calmweb
npm install
npm run build
```

### 2. Load into Chromium (Chrome, Brave, Arc, Edge, Vivaldi)

1. Open `chrome://extensions`
2. Enable **Developer mode** (top right)
3. Click **Load unpacked** and select the `dist/` directory
4. Click the CalmWeb toolbar icon (or open **Settings & Test**) and optionally click **Preload** to cache the default local model (`kev-0.6b`, ~340 MB once)

---

## Supported Models & APIs

| Backend | Model / Preset | Where It Runs | Notes |
| --- | --- | --- | --- |
| **Local Browser** *(Default)* | `kev-0.6b` (`onnx-community/kev-0.6b-ONNX`) | On-device WebGPU / WASM | Recommended. True System One model (~340 MB cached once, 8K context, ~115ms on WebGPU). |
| **Local Browser** | `open-jev` (`onnx-community/open-jev-deberta-v3-large-ONNX`) | On-device WebGPU / WASM | DeBERTa-v3-large System One model (~350 MB, 512 context). |
| **Local Browser** | `kev-4b` (`onnx-community/kev-4b-ONNX`) | On-device WebGPU | Highest local accuracy (~2.3 GB, capable GPU recommended). |
| **Local Browser** | `nli-fast` (`DeBERTa-v3-xsmall`) / `nli-tiny` (`MobileBERT`) | On-device WASM / WebGPU | Ultra-lightweight (~25–70 MB) zero-shot fallback for modest laptops. |
| **Local Vision** *(Optional)* | `CLIP ViT-B/32` / `SigLIP2 Base` | On-device WebGPU / WASM | Evaluates image pixels & video thumbnails locally. |
| **Gemini Decisions API** | **Google `gemini-decision-2`** / `gemini-decision-1` | Google AI Studio (`v1beta/decisions`) | Frontier multimodal decision model (~120–170ms, 262K context, 0 output tokens, native inline images, multi-item batching). |
| **Decision API** | **TypeSafe AI — Jev** (`https://api.typesafe.ai/v1/systemone`) | Cloud API | Frontier System One model (`jev-latest`). Supports multimodal images via `TypeSafe-Danger-Zone-Images` and multi-item batching. |
| **Decision API** | **Local `jevos`** (`http://127.0.0.1:8017/v1/systemone`) | Localhost server | Self-hosted wire-compatible Jev server (`feder-cr/jev`). No API key needed. |
| **Decision API** | **OpenRouter System One** (`https://openrouter.ai/api/v1/systemone`) | Cloud gateway | Access System One models with an OpenRouter key. |
| **OpenAI-Compatible** | Ollama, LM Studio, OpenAI, Groq, etc. | Localhost or Cloud | Structured JSON classifier for any chat completions endpoint. |

---

## How It Works

```text
Webpage (content.js)
  ├─ Semantic Extractor (posts, comments, links, images, videos — no nested duplicates)
  ├─ IntersectionObserver (viewport-first scanning, batched requests)
  └─ Shadow DOM Overlay Layer (blur / hide / replace without mutating host React/Vue DOM)
          │
          ▼ chrome.runtime.sendMessage
Background Service Worker (background.js)
  ├─ LRU Decision Cache + in-flight deduplication
  └─ DecisionEngine router
       ├─ Local Browser ────▶ MV3 Offscreen Document (offscreen.js)
       │                       └─ open-jev / Transformers.js + bundled local ORT WASM / WebGPU
       ├─ Gemini Decisions ─▶ POST /v1beta/decisions (Google gemini-decision-2 / 1, native multimodal)
       ├─ System One API ───▶ POST /v1/systemone (TypeSafe Jev / OpenRouter / local jevos)
       └─ OpenAI-Compat ────▶ POST /v1/chat/completions (Ollama / LM Studio / OpenAI)
```

---

## Privacy

- **Default mode is 100% local:** Page content is classified strictly inside your browser's MV3 offscreen document. Only initial ONNX model weights are fetched from Hugging Face and cached locally in browser storage.
- **No analytics, no telemetry, no tracking.**
- **Local-only key storage:** If you configure an external Decision API key, it is stored solely in `chrome.storage.local` and is stripped automatically when exporting settings JSON.

---

## Development & Tests

```bash
npm run dev        # Watch & rebuild dist/
npm run typecheck  # Strict TypeScript check
npm test           # Run Vitest suite (calibration, providers, cache, DOM extractor)
npm run pack       # Build & zip dist/ into calmweb-extension.zip
```

---

## License

[MIT](LICENSE) — built with care by [@musabgultekin](https://github.com/musabgultekin).
