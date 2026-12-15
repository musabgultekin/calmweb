import type { CalmWebSettings, ContentUnit, DecisionResult } from '../../shared/types';

export interface DecisionProvider {
  readonly kind: CalmWebSettings['provider'];
  classify(unit: ContentUnit, settings: CalmWebSettings): Promise<DecisionResult>;
}
