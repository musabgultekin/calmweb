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

interface StructuredDecisionJson {
  provokes_negative_emotion?: number;
  intensity?: number;
  primary_category?: string;
  probabilities?: Record<string, number>;
}

function extractJsonObject(raw: string): StructuredDecisionJson {
  const trimmed = raw.trim();
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(trimmed);
  const candidate = fenced ? fenced[1].trim() : trimmed;
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (start === -1 || end === -1 || end <= start) {
    throw new Error('Model response did not contain a valid JSON object.');
  }
  return JSON.parse(candidate.slice(start, end + 1)) as StructuredDecisionJson;
}

/**
 * Adapter for OpenAI-compatible chat endpoints (Ollama, LM Studio, OpenAI, Groq, OpenRouter Chat).
 * Evaluates content using a strict structured decision schema matching our System One primitives.
 */
export class OpenAiCompatibleProvider implements DecisionProvider {
  readonly kind = 'openai-compatible' as const;

  async classify(unit: ContentUnit, settings: CalmWebSettings): Promise<DecisionResult> {
    const startedAt = performance.now();
    const cfg = settings.openaiCompatible;
    const enabled = getEnabledCategories(settings);

    if (enabled.length === 0) {
      return makeSafeDecision(this.kind, cfg.model || 'local-llm', 0);
    }

    const endpoint = cfg.endpointUrl.trim();
    if (!endpoint) {
      throw new Error('OpenAI-compatible endpoint URL is not configured.');
    }

    const spec = buildDecisionQuestions(settings);
    const state = buildDecisionState(unit, settings);

    const categorySpecLines = spec.choiceOptions
      .map((opt) => `- "${opt}": ${spec.choiceDescriptions[opt]}`)
      .join('\n');

    const systemPrompt = [
      'You are a calibrated System One emotional-wellbeing decision classifier.',
      'Evaluate whether the given web content is likely to provoke negative emotions rather than being neutral, informative, constructive, or positive.',
      'Respond ONLY with a single compact JSON object matching this exact schema:',
      '{',
      '  "provokes_negative_emotion": <number 0.0 to 1.0>,',
      '  "intensity": <number 0.0 to 1.0>,',
      `  "primary_category": <one of ${JSON.stringify(spec.choiceOptions)}>,`,
      '  "probabilities": { "<category_id>": <number 0.0 to 1.0>, ... }',
      '}',
      'Categories:',
      categorySpecLines,
      'Be well-calibrated: neutral technical discussions, factual reporting without sensationalism, constructive feedback, and positive stories should receive low scores (< 0.3) and primary_category "safe".',
    ].join('\n');

    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    };
    if (cfg.apiKey.trim()) {
      headers.Authorization = `Bearer ${cfg.apiKey.trim()}`;
    }

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), cfg.timeoutMs);

    let response: Response;
    try {
      response = await fetch(endpoint, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          model: cfg.model.trim() || 'qwen2.5:3b',
          temperature: 0,
          response_format: { type: 'json_object' },
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: state },
          ],
        }),
        signal: controller.signal,
      });
    } catch (err) {
      clearTimeout(timeoutId);
      const msg = err instanceof Error ? err.message : String(err);
      throw new Error(`OpenAI-compatible request failed: ${msg}`);
    } finally {
      clearTimeout(timeoutId);
    }

    const rawText = await response.text();
    if (!response.ok) {
      throw new Error(`OpenAI-compatible HTTP ${response.status}: ${rawText.slice(0, 200)}`);
    }

    let parsedEnvelope: {
      model?: string;
      choices?: Array<{ message?: { content?: string } }>;
    };
    try {
      parsedEnvelope = JSON.parse(rawText);
    } catch {
      throw new Error(`OpenAI-compatible API returned non-JSON: ${rawText.slice(0, 160)}`);
    }

    const content = parsedEnvelope.choices?.[0]?.message?.content;
    if (!content) {
      throw new Error('OpenAI-compatible response contained no assistant content.');
    }

    const decision = extractJsonObject(content);
    const noulProbability = Number(decision.provokes_negative_emotion ?? 0);
    const intensityNormalized = Math.max(0, Math.min(1, Number(decision.intensity ?? noulProbability)));
    const primaryChoice = spec.choiceOptions.includes(String(decision.primary_category))
      ? String(decision.primary_category)
      : 'safe';

    const choiceProbabilities: Record<string, number> = {};
    if (decision.probabilities && typeof decision.probabilities === 'object') {
      for (const opt of spec.choiceOptions) {
        const val = Number(decision.probabilities[opt]);
        if (Number.isFinite(val)) {
          choiceProbabilities[opt] = Math.max(0, Math.min(1, val));
        }
      }
    }
    if (Object.keys(choiceProbabilities).length === 0) {
      choiceProbabilities[primaryChoice] = primaryChoice === 'safe' ? 1 - noulProbability : noulProbability;
      choiceProbabilities.safe = primaryChoice === 'safe' ? 1 - noulProbability : Math.max(0, 1 - noulProbability);
    }

    const levelIndex = Math.max(
      0,
      Math.min(INTENSITY_LEVELS.length - 1, Math.round(intensityNormalized * (INTENSITY_LEVELS.length - 1))),
    );

    const latencyMs = Math.round(performance.now() - startedAt);
    return calibrateDecision(
      {
        noulProbability,
        intensityNormalized,
        intensityLevel: INTENSITY_LEVELS[levelIndex],
        primaryChoice,
        choiceProbabilities,
      },
      settings,
      {
        provider: this.kind,
        model: parsedEnvelope.model || cfg.model,
        latencyMs,
        modality: 'text',
      },
    );
  }
}
