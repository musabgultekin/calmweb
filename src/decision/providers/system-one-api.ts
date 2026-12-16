import type { CalmWebSettings, ContentUnit, DecisionResult } from '../../shared/types';
import {
  COMPACT_INTENSITY_LEVELS,
  INTENSITY_LEVELS,
  buildCompactChoiceCriteria,
  buildDecisionQuestions,
  buildDecisionState,
  buildSharedRubricHeader,
  calibrateDecision,
  formatBatchItemBlock,
  getEnabledCategories,
  makeSafeDecision,
} from '../prompts';
import type { DecisionProvider } from './types';

interface SystemOneAnswer {
  type?: 'noul' | 'score' | 'choice';
  noul?: number;
  probability?: number;
  score?: number;
  normalized?: number;
  choice?: string;
  confidence?: number;
  probabilities?: Record<string, number>;
}

interface SystemOneResponse {
  model?: string;
  answers?: Record<string, SystemOneAnswer>;
  error?: { message?: string } | string;
}

function parseDataUrl(dataUrl: string): { format: string; base64: string } | null {
  const match = /^data:image\/([a-zA-Z0-9+.-]+);base64,(.+)$/.exec(dataUrl);
  if (!match) return null;
  const rawFormat = match[1].toLowerCase();
  const format = rawFormat === 'jpg' ? 'jpeg' : rawFormat;
  return { format, base64: match[2] };
}

/**
 * Provider for the System One Decision API (`POST /v1/systemone`):
 * - TypeSafe AI Jev (`https://api.typesafe.ai/v1/systemone`)
 * - OpenRouter System One (`https://openrouter.ai/api/v1/systemone`)
 * - Local `jevos` server (`http://127.0.0.1:8017/v1/systemone`)
 * - Any custom wire-compatible System One server
 * Supports native single-request multi-item batching with a shared rubric header.
 */
export class SystemOneApiProvider implements DecisionProvider {
  readonly kind = 'system-one-api' as const;

  async classify(unit: ContentUnit, settings: CalmWebSettings): Promise<DecisionResult> {
    const startedAt = performance.now();
    const cfg = settings.systemOneApi;
    const enabled = getEnabledCategories(settings);

    if (enabled.length === 0) {
      return makeSafeDecision(this.kind, cfg.model || 'jev-latest', 0);
    }

    const spec = buildDecisionQuestions(settings);
    const textState = buildDecisionState(unit, settings);

    const parsedImage =
      cfg.enableMultimodalImages && unit.imageDataUrl ? parseDataUrl(unit.imageDataUrl) : null;

    const hasImage = Boolean(parsedImage);
    const assetKey = 'calmweb_media_asset';

    const state: string | Record<string, string> = hasImage
      ? {
          content_type: unit.kind,
          text: unit.text.trim().slice(0, settings.maxTextLength) || '(no caption text)',
          media: assetKey,
        }
      : textState;

    const mediaHint = hasImage ? ' Consider both `text` and the visual content in `media`.' : '';

    const payload: Record<string, unknown> = {
      model: cfg.model.trim() || 'jev-latest',
      state,
      questions: {
        provokes_negative_emotion: {
          type: 'noul',
          instructions: `${spec.noulInstructions}${mediaHint}`,
        },
        negativity_intensity: {
          type: 'score',
          instructions: `${spec.scoreInstructions}${mediaHint}`,
          criteria: [...spec.scoreLevels],
        },
        primary_category: {
          type: 'choice',
          instructions: `${spec.choiceInstructions}${mediaHint}`,
          criteria: spec.choiceDescriptions,
        },
      },
    };

    if (parsedImage) {
      payload.assets = {
        [assetKey]: {
          type: 'image',
          format: parsedImage.format,
          data_base64: parsedImage.base64,
        },
      };
    }

    const data = await this.postSystemOne(payload, settings, hasImage);
    const latencyMs = Math.round(performance.now() - startedAt);

    return this.parseItemDecision(
      data.answers,
      'provokes_negative_emotion',
      'negativity_intensity',
      'primary_category',
      spec.scoreLevels.length,
      settings,
      {
        model: data.model || cfg.model || 'jev-latest',
        latencyMs,
        modality: hasImage ? (unit.text.trim() ? 'multimodal' : 'vision') : 'text',
      },
    );
  }

  async classifyBatch(units: ContentUnit[], settings: CalmWebSettings): Promise<DecisionResult[]> {
    if (units.length === 0) return [];
    if (units.length === 1) return [await this.classify(units[0], settings)];

    const startedAt = performance.now();
    const cfg = settings.systemOneApi;
    const enabled = getEnabledCategories(settings);

    if (enabled.length === 0) {
      return units.map(() => makeSafeDecision(this.kind, cfg.model || 'jev-latest', 0));
    }

    const rubricHeader = buildSharedRubricHeader(settings);
    const compactChoiceCriteria = buildCompactChoiceCriteria(settings);
    const parsedImages = units.map((u) =>
      cfg.enableMultimodalImages && u.imageDataUrl ? parseDataUrl(u.imageDataUrl) : null,
    );
    const hasAnyImage = parsedImages.some(Boolean);

    const assets: Record<string, unknown> = {};
    const stateBlocks = [rubricHeader];
    units.forEach((u, i) => {
      const img = parsedImages[i];
      let block = formatBatchItemBlock(i, u, settings);
      if (img) {
        const assetKey = `calmweb_media_${i}`;
        assets[assetKey] = {
          type: 'image',
          format: img.format,
          data_base64: img.base64,
        };
        block += `\nAttached image: ${assetKey}`;
      }
      stateBlocks.push(block);
    });

    const questions: Record<string, unknown> = {};
    units.forEach((_u, i) => {
      const imgHint = parsedImages[i] ? ` (including \`calmweb_media_${i}\`)` : '';
      questions[`i${i}_noul`] = {
        type: 'noul',
        instructions: `[Item ${i}]${imgHint} provokes strong negative emotions rather than being neutral, constructive, or positive.`,
      };
      questions[`i${i}_score`] = {
        type: 'score',
        instructions: `Emotional negativity of [Item ${i}]${imgHint}.`,
        criteria: [...COMPACT_INTENSITY_LEVELS],
      };
      questions[`i${i}_choice`] = {
        type: 'choice',
        instructions: `Best category for [Item ${i}]${imgHint} using the definitions above.`,
        criteria: compactChoiceCriteria,
      };
    });

    const payload: Record<string, unknown> = {
      model: cfg.model.trim() || 'jev-latest',
      state: stateBlocks.join('\n\n'),
      questions,
    };
    if (hasAnyImage) {
      payload.assets = assets;
    }

    const data = await this.postSystemOne(payload, settings, hasAnyImage);
    const latencyMs = Math.round(performance.now() - startedAt);
    const resolvedModel = data.model || cfg.model || 'jev-latest';

    return units.map((unit, i) => {
      const hasImg = Boolean(parsedImages[i]);
      return this.parseItemDecision(
        data.answers,
        `i${i}_noul`,
        `i${i}_score`,
        `i${i}_choice`,
        COMPACT_INTENSITY_LEVELS.length,
        settings,
        {
          model: resolvedModel,
          latencyMs,
          modality: hasImg ? (unit.text.trim() ? 'multimodal' : 'vision') : 'text',
        },
      );
    });
  }

  private async postSystemOne(
    payload: Record<string, unknown>,
    settings: CalmWebSettings,
    hasImage: boolean,
  ): Promise<SystemOneResponse> {
    const cfg = settings.systemOneApi;
    const endpoint = cfg.endpointUrl.trim();
    if (!endpoint) {
      throw new Error('System One Decision API endpoint URL is not configured.');
    }

    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    };
    if (cfg.apiKey.trim()) {
      headers.Authorization = `Bearer ${cfg.apiKey.trim()}`;
    }
    if (hasImage) {
      headers['TypeSafe-Danger-Zone-Images'] = 'true';
    }

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), cfg.timeoutMs);

    let response: Response;
    try {
      response = await fetch(endpoint, {
        method: 'POST',
        headers,
        body: JSON.stringify(payload),
        signal: controller.signal,
      });
    } catch (err) {
      clearTimeout(timeoutId);
      const msg = err instanceof Error ? err.message : String(err);
      throw new Error(`Decision API request failed: ${msg}`);
    } finally {
      clearTimeout(timeoutId);
    }

    const rawText = await response.text();
    let data: SystemOneResponse;
    try {
      data = JSON.parse(rawText) as SystemOneResponse;
    } catch {
      throw new Error(`Decision API returned non-JSON (${response.status}): ${rawText.slice(0, 160)}`);
    }

    if (!response.ok) {
      const apiErr =
        typeof data.error === 'string'
          ? data.error
          : data.error?.message || rawText.slice(0, 200);
      throw new Error(`Decision API HTTP ${response.status}: ${apiErr}`);
    }

    if (!data.answers) {
      throw new Error('Decision API response is missing the `answers` field.');
    }

    return data;
  }

  private parseItemDecision(
    answers: SystemOneResponse['answers'],
    noulKey: string,
    scoreKey: string,
    choiceKey: string,
    scoreLevelCount: number,
    settings: CalmWebSettings,
    meta: { model: string; latencyMs: number; modality: 'text' | 'vision' | 'multimodal' },
  ): DecisionResult {
    const noulAnswer = answers?.[noulKey];
    const scoreAnswer = answers?.[scoreKey];
    const choiceAnswer = answers?.[choiceKey];

    const noulProbability = noulAnswer?.noul ?? noulAnswer?.probability ?? 0;

    const maxLevelIdx = Math.max(1, scoreLevelCount - 1);
    const rawScoreVal = scoreAnswer?.score ?? 0;
    const intensityNormalized =
      typeof scoreAnswer?.normalized === 'number'
        ? scoreAnswer.normalized
        : Math.max(0, Math.min(1, rawScoreVal / maxLevelIdx));
    const levelIndex = Math.max(
      0,
      Math.min(INTENSITY_LEVELS.length - 1, Math.round(intensityNormalized * maxLevelIdx)),
    );

    const choiceProbabilities: Record<string, number> = choiceAnswer?.probabilities
      ? { ...choiceAnswer.probabilities }
      : {
          [choiceAnswer?.choice || 'safe']: choiceAnswer?.confidence ?? 1,
        };

    return calibrateDecision(
      {
        noulProbability,
        intensityNormalized,
        intensityLevel: INTENSITY_LEVELS[levelIndex],
        primaryChoice: choiceAnswer?.choice || 'safe',
        choiceProbabilities,
      },
      settings,
      {
        provider: this.kind,
        model: meta.model,
        latencyMs: meta.latencyMs,
        modality: meta.modality,
      },
    );
  }
}
