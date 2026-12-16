import type { CalmWebSettings, ContentUnit, DecisionResult } from '../shared/types';
import { GeminiDecisionsProvider } from './providers/gemini-decisions';
import { OpenAiCompatibleProvider } from './providers/openai-compatible';
import { SystemOneApiProvider } from './providers/system-one-api';

export type LocalClassifyBridge = (
  unit: ContentUnit,
  settings: CalmWebSettings,
) => Promise<DecisionResult>;

/**
 * Unified Decision Engine router.
 * Dispatches content evaluation to whichever backend the user configured:
 * 1. Local in-browser System One / NLI / Vision models (via Offscreen Document bridge)
 * 2. Google Gemini Decisions API (`gemini-decision-2`, `gemini-decision-1`)
 * 3. External or self-hosted System One Decision API (TypeSafe Jev, OpenRouter, local jevos)
 * 4. OpenAI-compatible structured JSON endpoint (Ollama, LM Studio, OpenAI, etc.)
 */
export class DecisionEngine {
  private readonly geminiDecisionsProvider = new GeminiDecisionsProvider();
  private readonly systemOneProvider = new SystemOneApiProvider();
  private readonly openAiProvider = new OpenAiCompatibleProvider();

  constructor(private readonly localBridge: LocalClassifyBridge) {}

  async classify(unit: ContentUnit, settings: CalmWebSettings): Promise<DecisionResult> {
    switch (settings.provider) {
      case 'local-browser':
        return this.localBridge(unit, settings);
      case 'gemini-decisions':
        return this.geminiDecisionsProvider.classify(unit, settings);
      case 'system-one-api':
        return this.systemOneProvider.classify(unit, settings);
      case 'openai-compatible':
        return this.openAiProvider.classify(unit, settings);
      default:
        throw new Error(`Unsupported decision provider: ${String(settings.provider)}`);
    }
  }
}
