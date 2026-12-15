import { env, pipeline } from '@huggingface/transformers';
import { OpenJev, choice, noul, score } from 'open-jev';
import { LOCAL_TEXT_MODELS, LOCAL_VISION_MODELS } from '../../shared/defaults';
import type {
  CalmWebSettings,
  ContentUnit,
  DecisionResult,
  LocalBrowserConfig,
  ModelStatus,
} from '../../shared/types';
import {
  INTENSITY_LEVELS,
  buildDecisionQuestions,
  buildDecisionState,
  buildVisionPrompts,
  calibrateDecision,
  getEnabledCategories,
  makeSafeDecision,
} from '../prompts';

type StatusListener = (status: ModelStatus) => void;

type ZeroShotTextFn = (
  text: string,
  labels: string[],
  options?: { multi_label?: boolean; hypothesis_template?: string },
) => Promise<{ sequence: string; labels: string[]; scores: number[] }>;

type ZeroShotImageFn = (
  image: string,
  labels: string[],
) => Promise<Array<{ label: string; score: number }>>;

let envConfigured = false;

/**
 * Configures Transformers.js + ONNX Runtime strictly for Chrome Extension MV3:
 * - Loads WASM binaries from the bundled local `wasm/` folder (no remote CDN scripts -> MV3 CSP safe)
 * - Uses browser Cache API to persist downloaded model weights across sessions
 */
export function configureTransformersEnv(): void {
  if (envConfigured) return;
  envConfigured = true;

  env.allowLocalModels = false;
  env.useBrowserCache = true;
  env.useWasmCache = false;

  const onnxBackend = env.backends?.onnx;
  if (onnxBackend?.wasm) {
    if (typeof chrome !== 'undefined' && chrome.runtime?.getURL) {
      onnxBackend.wasm.wasmPaths = {
        mjs: chrome.runtime.getURL('wasm/ort-wasm-simd-threaded.asyncify.mjs'),
        wasm: chrome.runtime.getURL('wasm/ort-wasm-simd-threaded.asyncify.wasm'),
      };
    }
    onnxBackend.wasm.proxy = false;
    if (typeof self !== 'undefined' && !(self as unknown as { crossOriginIsolated?: boolean }).crossOriginIsolated) {
      onnxBackend.wasm.numThreads = 1;
    }
  }
}

function resolveTextModelSpec(cfg: LocalBrowserConfig): {
  runtime: 'open-jev' | 'nli-zero-shot';
  modelId: string;
  key: string;
} {
  if (cfg.modelPreset === 'custom') {
    const customId = cfg.customModelId.trim() || 'kev-0.6b';
    const isLikelyNli = /mnli|zeroshot|nli/i.test(customId) && !/open-jev|kev/i.test(customId);
    return {
      runtime: isLikelyNli ? 'nli-zero-shot' : 'open-jev',
      modelId: customId,
      key: `${isLikelyNli ? 'nli' : 'jev'}:${customId}:${cfg.device}:${cfg.dtype}`,
    };
  }
  const meta = LOCAL_TEXT_MODELS[cfg.modelPreset] ?? LOCAL_TEXT_MODELS['kev-0.6b'];
  return {
    runtime: meta.runtime,
    modelId: meta.repoId,
    key: `${meta.runtime}:${meta.repoId}:${cfg.device}:${cfg.dtype}`,
  };
}

function resolveVisionModelSpec(cfg: LocalBrowserConfig): { modelId: string; key: string } {
  const modelId =
    cfg.visionModelPreset === 'custom'
      ? cfg.customVisionModelId.trim() || LOCAL_VISION_MODELS['clip-base-32'].repoId
      : LOCAL_VISION_MODELS[cfg.visionModelPreset]?.repoId ?? LOCAL_VISION_MODELS['clip-base-32'].repoId;
  return {
    modelId,
    key: `vision:${modelId}:${cfg.device}`,
  };
}

/**
 * Local in-browser Decision Engine running inside the MV3 Offscreen Document.
 * Supports:
 * - True System One decision models via `open-jev` (`kev-0.6b`, `open-jev`, `kev-4b`)
 * - Lightweight zero-shot NLI models via Transformers.js (`nli-fast`, `nli-tiny`)
 * - Optional zero-shot visual classification via CLIP / SigLIP for images & video frames
 */
export class LocalBrowserDecisionRunner {
  private jevInstance: OpenJev | null = null;
  private nliClassifier: ZeroShotTextFn | null = null;
  private activeTextKey: string | null = null;
  private loadingTextPromise: Promise<void> | null = null;

  private visionClassifier: ZeroShotImageFn | null = null;
  private activeVisionKey: string | null = null;
  private loadingVisionPromise: Promise<void> | null = null;

  private inferenceQueue: Promise<unknown> = Promise.resolve();
  private status: ModelStatus = {
    state: 'idle',
    provider: 'local-browser',
    model: 'kev-0.6b',
    progress: 0,
    updatedAt: Date.now(),
  };

  constructor(private readonly onStatus?: StatusListener) {
    configureTransformersEnv();
  }

  getStatus(): ModelStatus {
    return { ...this.status };
  }

  private emitStatus(patch: Partial<ModelStatus>): void {
    this.status = {
      ...this.status,
      ...patch,
      provider: 'local-browser',
      updatedAt: Date.now(),
    };
    this.onStatus?.(this.getStatus());
  }

  async ensureTextModelLoaded(cfg: LocalBrowserConfig): Promise<void> {
    const spec = resolveTextModelSpec(cfg);
    if (this.activeTextKey === spec.key && (this.jevInstance || this.nliClassifier)) {
      return;
    }
    if (this.loadingTextPromise && this.activeTextKey === spec.key) {
      return this.loadingTextPromise;
    }

    await this.disposeTextModel();
    this.activeTextKey = spec.key;

    this.emitStatus({
      state: 'loading',
      model: spec.modelId,
      progress: 0,
      loadedBytes: 0,
      totalBytes: undefined,
      error: undefined,
    });

    this.loadingTextPromise = (async () => {
      try {
        if (spec.runtime === 'open-jev') {
          const jev = await OpenJev.load({
            model: spec.modelId,
            device: cfg.device,
            dtype: cfg.dtype,
            onProgress: (p) => {
              this.emitStatus({
                state: 'loading',
                model: spec.modelId,
                progress: Math.round(p.progress * 100),
                loadedBytes: p.loaded,
                totalBytes: p.total,
              });
            },
          });
          this.jevInstance = jev;
          this.emitStatus({
            state: 'ready',
            model: jev.runtime.model,
            device: jev.runtime.device,
            dtype: jev.runtime.dtype,
            progress: 100,
          });
        } else {
          const deviceOpt = cfg.device === 'auto' ? undefined : cfg.device;
          const clf = (await pipeline('zero-shot-classification', spec.modelId, {
            device: deviceOpt,
            dtype: 'q8',
            progress_callback: (info: { status?: string; progress?: number; loaded?: number; total?: number }) => {
              if (typeof info.progress === 'number') {
                this.emitStatus({
                  state: 'loading',
                  model: spec.modelId,
                  progress: Math.round(info.progress),
                  loadedBytes: info.loaded,
                  totalBytes: info.total,
                });
              }
            },
          } as Parameters<typeof pipeline>[2])) as unknown as ZeroShotTextFn;
          this.nliClassifier = clf;
          this.emitStatus({
            state: 'ready',
            model: spec.modelId,
            device: cfg.device === 'auto' ? 'webgpu/wasm' : cfg.device,
            dtype: 'q8',
            progress: 100,
          });
        }
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        this.activeTextKey = null;
        this.emitStatus({
          state: 'error',
          model: spec.modelId,
          error: message,
        });
        throw err;
      } finally {
        this.loadingTextPromise = null;
      }
    })();

    return this.loadingTextPromise;
  }

  async ensureVisionModelLoaded(cfg: LocalBrowserConfig): Promise<void> {
    const spec = resolveVisionModelSpec(cfg);
    if (this.activeVisionKey === spec.key && this.visionClassifier) {
      return;
    }
    if (this.loadingVisionPromise && this.activeVisionKey === spec.key) {
      return this.loadingVisionPromise;
    }

    await this.disposeVisionModel();
    this.activeVisionKey = spec.key;

    this.emitStatus({
      visionState: 'loading',
      visionModel: spec.modelId,
      visionProgress: 0,
    });

    this.loadingVisionPromise = (async () => {
      try {
        const deviceOpt = cfg.device === 'auto' ? undefined : cfg.device;
        const clf = (await pipeline('zero-shot-image-classification', spec.modelId, {
          device: deviceOpt,
          dtype: 'q8',
          progress_callback: (info: { progress?: number }) => {
            if (typeof info.progress === 'number') {
              this.emitStatus({
                visionState: 'loading',
                visionModel: spec.modelId,
                visionProgress: Math.round(info.progress),
              });
            }
          },
        } as Parameters<typeof pipeline>[2])) as unknown as ZeroShotImageFn;
        this.visionClassifier = clf;
        this.emitStatus({
          visionState: 'ready',
          visionModel: spec.modelId,
          visionProgress: 100,
        });
      } catch (err) {
        this.activeVisionKey = null;
        this.emitStatus({
          visionState: 'error',
          visionModel: spec.modelId,
          error: err instanceof Error ? err.message : String(err),
        });
        throw err;
      } finally {
        this.loadingVisionPromise = null;
      }
    })();

    return this.loadingVisionPromise;
  }

  async preload(settings: CalmWebSettings): Promise<ModelStatus> {
    await this.ensureTextModelLoaded(settings.localBrowser);
    if (settings.localBrowser.enableVision) {
      await this.ensureVisionModelLoaded(settings.localBrowser);
    }
    return this.getStatus();
  }

  classify(unit: ContentUnit, settings: CalmWebSettings): Promise<DecisionResult> {
    const task = this.inferenceQueue.then(() => this.runClassify(unit, settings));
    this.inferenceQueue = task.catch(() => undefined);
    return task;
  }

  private async runClassify(unit: ContentUnit, settings: CalmWebSettings): Promise<DecisionResult> {
    const startedAt = performance.now();
    const enabled = getEnabledCategories(settings);
    if (enabled.length === 0) {
      return makeSafeDecision('local-browser', this.status.model, 0);
    }

    const hasMeaningfulText = unit.text.trim().length >= Math.min(12, settings.minTextLength);
    const visualSource =
      settings.localBrowser.enableVision && (unit.kind === 'image' || unit.kind === 'video')
        ? unit.imageDataUrl || unit.imageUrl
        : undefined;

    let textDecision: DecisionResult | null = null;
    let visionDecision: DecisionResult | null = null;

    if (hasMeaningfulText) {
      textDecision = await this.classifyText(unit, settings);
    }

    if (visualSource && (!textDecision || !textDecision.flagged)) {
      try {
        visionDecision = await this.classifyVisual(visualSource, settings);
      } catch {
        // Gracefully fall back to text metadata decision if a cross-origin image fails to fetch/decode
      }
    }

    if (textDecision && visionDecision) {
      const pick = visionDecision.score > textDecision.score ? visionDecision : textDecision;
      return {
        ...pick,
        modality: 'multimodal',
        latencyMs: Math.round(performance.now() - startedAt),
      };
    }

    if (textDecision) return textDecision;
    if (visionDecision) return visionDecision;

    return makeSafeDecision('local-browser', this.status.model, Math.round(performance.now() - startedAt));
  }

  private async classifyText(
    unit: ContentUnit,
    settings: CalmWebSettings,
  ): Promise<DecisionResult> {
    await this.ensureTextModelLoaded(settings.localBrowser);
    const inferenceStart = performance.now();
    const spec = buildDecisionQuestions(settings);
    const state = buildDecisionState(unit, settings);

    if (this.jevInstance) {
      const answers = await this.jevInstance.decide(state, {
        provokes: noul(spec.noulInstructions),
        intensity: score(spec.scoreInstructions, spec.scoreLevels),
        category: choice(spec.choiceInstructions, spec.choiceOptions, spec.choiceDescriptions),
      });

      return calibrateDecision(
        {
          noulProbability: answers.provokes.probability,
          intensityNormalized: answers.intensity.normalized,
          intensityLevel: answers.intensity.level,
          primaryChoice: answers.category.choice,
          choiceProbabilities: answers.category.probabilities,
        },
        settings,
        {
          provider: 'local-browser',
          model: this.jevInstance.runtime.model,
          latencyMs: Math.round(performance.now() - inferenceStart),
          modality: 'text',
        },
      );
    }

    if (this.nliClassifier) {
      const enabled = getEnabledCategories(settings);
      const safeLabel = 'neutral, informative, constructive, or emotionally positive content';
      const labelToId = new Map<string, string>();
      const candidateLabels: string[] = [safeLabel];
      labelToId.set(safeLabel, 'safe');

      for (const cat of enabled) {
        const promptLabel = `${cat.label.toLowerCase()} (${cat.description.slice(0, 75)})`;
        candidateLabels.push(promptLabel);
        labelToId.set(promptLabel, cat.id);
      }

      const out = await this.nliClassifier(state, candidateLabels, {
        multi_label: true,
        hypothesis_template: 'This web content evokes {}.',
      });

      const rawProbs: Record<string, number> = {};
      let maxNeg = 0;
      let topNegId = enabled[0].id;
      let safeScore = 0.5;

      out.labels.forEach((lbl, idx) => {
        const id = labelToId.get(lbl);
        const s = out.scores[idx] ?? 0;
        if (!id) return;
        rawProbs[id] = s;
        if (id === 'safe') {
          safeScore = s;
        } else if (s > maxNeg) {
          maxNeg = s;
          topNegId = id;
        }
      });

      // Normalize choice distribution across candidate labels
      const total = Object.values(rawProbs).reduce((acc, v) => acc + v, 0) || 1;
      const choiceProbabilities: Record<string, number> = {};
      for (const [k, v] of Object.entries(rawProbs)) {
        choiceProbabilities[k] = v / total;
      }

      const noulProbability = maxNeg / (maxNeg + safeScore + 1e-6);
      const primaryChoice = safeScore >= maxNeg ? 'safe' : topNegId;
      const levelIdx = Math.min(
        INTENSITY_LEVELS.length - 1,
        Math.max(0, Math.round(maxNeg * (INTENSITY_LEVELS.length - 1))),
      );

      return calibrateDecision(
        {
          noulProbability,
          intensityNormalized: maxNeg,
          intensityLevel: INTENSITY_LEVELS[levelIdx],
          primaryChoice,
          choiceProbabilities,
        },
        settings,
        {
          provider: 'local-browser',
          model: this.status.model,
          latencyMs: Math.round(performance.now() - inferenceStart),
          modality: 'text',
        },
      );
    }

    throw new Error('No local decision model is initialized.');
  }

  private async classifyVisual(
    imageSource: string,
    settings: CalmWebSettings,
  ): Promise<DecisionResult> {
    await this.ensureVisionModelLoaded(settings.localBrowser);
    const inferenceStart = performance.now();
    if (!this.visionClassifier) {
      throw new Error('Local vision classifier is not loaded.');
    }

    const { safePrompts, negativePrompts } = buildVisionPrompts(settings);
    const allLabels = [...safePrompts, ...negativePrompts.map((p) => p.prompt)];
    const results = await this.visionClassifier(imageSource, allLabels);

    const scoreMap = new Map<string, number>();
    for (const r of results) {
      scoreMap.set(r.label, r.score);
    }

    const safeTotal = safePrompts.reduce((sum, p) => sum + (scoreMap.get(p) ?? 0), 0);
    const choiceProbabilities: Record<string, number> = { safe: safeTotal };

    let topNegId = negativePrompts[0]?.categoryId ?? 'safe';
    let topNegProb = 0;
    let negTotal = 0;

    for (const item of negativePrompts) {
      const p = scoreMap.get(item.prompt) ?? 0;
      choiceProbabilities[item.categoryId] = p;
      negTotal += p;
      if (p > topNegProb) {
        topNegProb = p;
        topNegId = item.categoryId;
      }
    }

    const noulProbability = negTotal / (negTotal + safeTotal + 1e-6);
    const primaryChoice = safeTotal >= topNegProb ? 'safe' : topNegId;
    const levelIdx = Math.min(
      INTENSITY_LEVELS.length - 1,
      Math.max(0, Math.round(noulProbability * (INTENSITY_LEVELS.length - 1))),
    );

    return calibrateDecision(
      {
        noulProbability,
        intensityNormalized: noulProbability,
        intensityLevel: INTENSITY_LEVELS[levelIdx],
        primaryChoice,
        choiceProbabilities,
      },
      settings,
      {
        provider: 'local-browser',
        model: this.status.visionModel || LOCAL_VISION_MODELS['clip-base-32'].repoId,
        latencyMs: Math.round(performance.now() - inferenceStart),
        modality: 'vision',
      },
    );
  }

  async disposeTextModel(): Promise<void> {
    if (this.jevInstance) {
      try {
        await this.jevInstance.dispose();
      } catch {
        // ignore dispose errors
      }
      this.jevInstance = null;
    }
    this.nliClassifier = null;
    this.activeTextKey = null;
  }

  async disposeVisionModel(): Promise<void> {
    this.visionClassifier = null;
    this.activeVisionKey = null;
  }

  async disposeAll(): Promise<void> {
    await this.disposeTextModel();
    await this.disposeVisionModel();
    this.emitStatus({ state: 'idle', progress: 0, visionState: 'idle', visionProgress: 0 });
  }
}
