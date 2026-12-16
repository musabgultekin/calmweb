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

interface GeminiNoulAnswer {
  type?: 'noul';
  noul?: number;
  confidence?: number;
}

interface GeminiScoreAnswer {
  type?: 'score';
  score?: number;
  confidence?: number;
  probabilities?: Record<string, number>;
  legend?: Record<string, string>;
}

interface GeminiChoiceAnswer {
  type?: 'choice';
  choice?: string;
  confidence?: number;
  probabilities?: Record<string, number>;
}

interface GeminiDecisionsResponse {
  model?: string;
  answers?: Record<string, GeminiNoulAnswer & GeminiScoreAnswer & GeminiChoiceAnswer>;
  error?: { message?: string; status?: string; code?: number } | string;
}

function parseImageDataUrl(dataUrl: string): { mimeType: string; base64: string } | null {
  const match = /^data:(image\/[a-zA-Z0-9+.-]+);base64,(.+)$/.exec(dataUrl);
  if (!match) return null;
  const rawMime = match[1].toLowerCase();
  const mimeType = rawMime === 'image/jpg' ? 'image/jpeg' : rawMime;
  return { mimeType, base64: match[2] };
}

/**
 * Provider for Google's Gemini Decisions API (`POST /v1beta/decisions`):
 * - `gemini-decision-2` (frontier multimodal decision model, 0 output tokens)
 * - `gemini-decision-1`
 * Supports native single-request multi-item batching with a shared rubric header (~2-3x cheaper).
 */
export class GeminiDecisionsProvider implements DecisionProvider {
  readonly kind = 'gemini-decisions' as const;

  async classify(unit: ContentUnit, settings: CalmWebSettings): Promise<DecisionResult> {
    const startedAt = performance.now();
    const cfg = settings.geminiDecisions;
    const enabled = getEnabledCategories(settings);
    const model = cfg.model.trim() || 'gemini-decision-2';

    if (enabled.length === 0) {
      return makeSafeDecision(this.kind, model, 0);
    }

    const spec = buildDecisionQuestions(settings);
    const textState = buildDecisionState(unit, settings);
    const parsedImage =
      cfg.enableMultimodalImages && unit.imageDataUrl ? parseImageDataUrl(unit.imageDataUrl) : null;
    const hasImage = Boolean(parsedImage);

    const input: string | Array<Record<string, unknown>> = parsedImage
      ? [
          {
            type: 'image',
            mime_type: parsedImage.mimeType,
            data: parsedImage.base64,
            resolution: cfg.imageResolution || 'low',
          },
          ...(textState ? [{ type: 'text', text: textState }] : []),
        ]
      : textState;

    const data = await this.postDecision(
      {
        model,
        input,
        questions: {
          provokes_negative_emotion: {
            type: 'noul',
            instructions: spec.noulInstructions,
          },
          negativity_intensity: {
            type: 'score',
            instructions: spec.scoreInstructions,
            criteria: [...spec.scoreLevels],
          },
          primary_category: {
            type: 'choice',
            instructions: spec.choiceInstructions,
            criteria: spec.choiceDescriptions,
          },
        },
      },
      settings,
    );

    const latencyMs = Math.round(performance.now() - startedAt);
    return this.parseItemDecision(
      data.answers,
      'provokes_negative_emotion',
      'negativity_intensity',
      'primary_category',
      spec.scoreLevels.length,
      settings,
      {
        model: data.model || model,
        latencyMs,
        modality: hasImage ? (unit.text.trim() ? 'multimodal' : 'vision') : 'text',
      },
    );
  }

  async classifyBatch(units: ContentUnit[], settings: CalmWebSettings): Promise<DecisionResult[]> {
    if (units.length === 0) return [];
    if (units.length === 1) return [await this.classify(units[0], settings)];

    const startedAt = performance.now();
    const cfg = settings.geminiDecisions;
    const enabled = getEnabledCategories(settings);
    const model = cfg.model.trim() || 'gemini-decision-2';

    if (enabled.length === 0) {
      return units.map(() => makeSafeDecision(this.kind, model, 0));
    }

    const rubricHeader = buildSharedRubricHeader(settings);
    const compactChoiceCriteria = buildCompactChoiceCriteria(settings);
    const parsedImages = units.map((u) =>
      cfg.enableMultimodalImages && u.imageDataUrl ? parseImageDataUrl(u.imageDataUrl) : null,
    );
    const hasAnyImage = parsedImages.some(Boolean);

    let input: string | Array<Record<string, unknown>>;
    if (!hasAnyImage) {
      const blocks = [rubricHeader, ...units.map((u, i) => formatBatchItemBlock(i, u, settings))];
      input = blocks.join('\n\n');
    } else {
      const parts: Array<Record<string, unknown>> = [{ type: 'text', text: rubricHeader }];
      units.forEach((u, i) => {
        const img = parsedImages[i];
        const blockText = formatBatchItemBlock(i, u, settings);
        parts.push({ type: 'text', text: blockText });
        if (img) {
          parts.push({
            type: 'image',
            mime_type: img.mimeType,
            data: img.base64,
            resolution: cfg.imageResolution || 'low',
          });
        }
      });
      input = parts;
    }

    const questions: Record<string, unknown> = {};
    units.forEach((_u, i) => {
      const imgHint = parsedImages[i] ? ' (including its attached image)' : '';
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

    const data = await this.postDecision({ model, input, questions }, settings);
    const latencyMs = Math.round(performance.now() - startedAt);
    const resolvedModel = data.model || model;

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

  private async postDecision(
    payload: Record<string, unknown>,
    settings: CalmWebSettings,
  ): Promise<GeminiDecisionsResponse> {
    const cfg = settings.geminiDecisions;
    const endpoint = cfg.endpointUrl.trim();
    if (!endpoint) {
      throw new Error('Gemini Decisions API endpoint URL is not configured.');
    }

    const apiKey = cfg.apiKey.trim();
    if (!apiKey) {
      throw new Error('Google AI Studio API key is required for Gemini Decisions.');
    }

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), cfg.timeoutMs);

    let response: Response;
    try {
      response = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': apiKey,
        },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });
    } catch (err) {
      clearTimeout(timeoutId);
      const msg = err instanceof Error ? err.message : String(err);
      throw new Error(`Gemini Decisions request failed: ${msg}`);
    } finally {
      clearTimeout(timeoutId);
    }

    const rawText = await response.text();
    let data: GeminiDecisionsResponse;
    try {
      data = JSON.parse(rawText) as GeminiDecisionsResponse;
    } catch {
      throw new Error(
        `Gemini Decisions API returned non-JSON (${response.status}): ${rawText.slice(0, 160)}`,
      );
    }

    if (!response.ok) {
      const apiErr =
        typeof data.error === 'string'
          ? data.error
          : data.error?.message || rawText.slice(0, 200);
      throw new Error(`Gemini Decisions HTTP ${response.status}: ${apiErr}`);
    }

    if (!data.answers) {
      throw new Error('Gemini Decisions response is missing the `answers` field.');
    }
    return data;
  }

  private parseItemDecision(
    answers: GeminiDecisionsResponse['answers'],
    noulKey: string,
    scoreKey: string,
    choiceKey: string,
    scoreLevelCount: number,
    settings: CalmWebSettings,
    meta: { model: string; latencyMs: number; modality: 'text' | 'vision' | 'multimodal' },
  ): DecisionResult {
    const noulProbability = answers?.[noulKey]?.noul ?? 0;
    const maxLevelIdx = Math.max(1, scoreLevelCount - 1);
    const rawScoreVal = answers?.[scoreKey]?.score ?? 0;
    const intensityNormalized = Math.max(0, Math.min(1, rawScoreVal / maxLevelIdx));
    const levelIndex = Math.max(
      0,
      Math.min(INTENSITY_LEVELS.length - 1, Math.round(intensityNormalized * maxLevelIdx)),
    );

    const choiceAnswer = answers?.[choiceKey];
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
