import type { CalmWebSettings, ContentUnit, DecisionResult } from '../../shared/types';

export interface DecisionProvider {
  readonly kind: CalmWebSettings['provider'];
  classify(unit: ContentUnit, settings: CalmWebSettings): Promise<DecisionResult>;
  /** Optional native multi-item single-request batching for System One / Gemini Decisions APIs. */
  classifyBatch?(units: ContentUnit[], settings: CalmWebSettings): Promise<DecisionResult[]>;
}
