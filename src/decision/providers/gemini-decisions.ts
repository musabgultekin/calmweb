import type { CalmWebSettings, ContentUnit, DecisionResult } from '../../shared/types';
import {
  INTENSITY_LEVELS,
  buildDecisionQuestions,
  buildDecisionState,
  calibrateDecision,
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
  answers?: {
    provokes_negative_emotion?: GeminiNoulAnswer;
    negativity_intensity?: GeminiScoreAnswer;
    primary_category?: GeminiChoiceAnswer;
  };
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

    const endpoint = cfg.endpointUrl.trim();
    if (!endpoint) {
      throw new Error('Gemini Decisions API endpoint URL is not configured.');
    }

    const apiKey = cfg.apiKey.trim();
    if (!apiKey) {
      throw new Error('Google AI Studio API key is required for Gemini Decisions.');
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

    const payload = {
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
    };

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

    const answers = data.answers;
    if (!answers) {
      throw new Error('Gemini Decisions response is missing the `answers` field.');
    }

    const noulProbability = answers.provokes_negative_emotion?.noul ?? 0;

    const maxLevelIdx = Math.max(1, spec.scoreLevels.length - 1);
    const rawScoreVal = answers.negativity_intensity?.score ?? 0;
    const intensityNormalized = Math.max(0, Math.min(1, rawScoreVal / maxLevelIdx));
    const levelIndex = Math.max(
      0,
      Math.min(INTENSITY_LEVELS.length - 1, Math.round(intensityNormalized * maxLevelIdx)),
    );

    const choiceAnswer = answers.primary_category;
    const choiceProbabilities: Record<string, number> = choiceAnswer?.probabilities
      ? { ...choiceAnswer.probabilities }
      : {
          [choiceAnswer?.choice || 'safe']: choiceAnswer?.confidence ?? 1,
        };

    const latencyMs = Math.round(performance.now() - startedAt);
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
        model: data.model || model,
        latencyMs,
        modality: hasImage ? (unit.text.trim() ? 'multimodal' : 'vision') : 'text',
      },
    );
  }
}
