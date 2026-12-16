import type {
  CalmWebSettings,
  ContentUnit,
  DecisionResult,
  EmotionCategory,
  ProviderKind,
  TypedDecisionTrace,
} from '../shared/types';

export const INTENSITY_LEVELS = [
  'positive or neutral',
  'mildly negative or tense',
  'clearly negative or distressing',
  'strongly provocative, hateful, or ragebait',
] as const;

export const COMPACT_INTENSITY_LEVELS = [
  'neutral/positive',
  'mildly negative',
  'clearly negative',
  'strongly provocative',
] as const;

export interface DecisionQuestionSpec {
  noulInstructions: string;
  scoreInstructions: string;
  scoreLevels: readonly string[];
  choiceInstructions: string;
  choiceOptions: string[];
  choiceDescriptions: Record<string, string>;
}

export interface RawTypedAnswers {
  noulProbability: number;
  intensityNormalized: number;
  intensityLevel: string;
  primaryChoice: string;
  choiceProbabilities: Record<string, number>;
}

export function getEnabledCategories(settings: CalmWebSettings): EmotionCategory[] {
  return settings.categories.filter((c) => c.enabled);
}

export function buildDecisionState(unit: ContentUnit, settings: CalmWebSettings): string {
  const cleaned = unit.text.trim().replace(/\s+/g, ' ').slice(0, settings.maxTextLength);
  const parts: string[] = [];

  parts.push(`Content type: ${unit.kind}`);
  if (unit.pageDomain) {
    parts.push(`Site: ${unit.pageDomain}`);
  }
  if (unit.sourceUrl && unit.kind === 'link') {
    parts.push(`Link target: ${unit.sourceUrl.slice(0, 140)}`);
  }
  if (cleaned) {
    parts.push(`Content:\n${cleaned}`);
  }

  return parts.join('\n');
}

export function buildDecisionQuestions(settings: CalmWebSettings): DecisionQuestionSpec {
  const enabled = getEnabledCategories(settings);
  const labelList = enabled.map((c) => c.label.toLowerCase()).join(', ');
  const customNote = settings.customContext ? ` Additional user preference: ${settings.customContext}` : '';

  const choiceOptions = [...enabled.map((c) => c.id), 'safe'];
  const choiceDescriptions: Record<string, string> = {};
  for (const cat of enabled) {
    choiceDescriptions[cat.id] = `${cat.label} — ${cat.description}`;
  }
  choiceDescriptions.safe =
    'Neutral, informative, constructive, educational, everyday, humorous, or emotionally positive content.';

  return {
    noulInstructions:
      `This content is likely to provoke strong negative emotions (${labelList}) in a reader, ` +
      `rather than being neutral, informative, constructive, or positive.${customNote}`,
    scoreInstructions:
      `How emotionally distressing, provoking, hostile, or depressing is this content?${customNote}`,
    scoreLevels: INTENSITY_LEVELS,
    choiceInstructions:
      `Which negative emotional category best describes this content, or is it safe?${customNote}`,
    choiceOptions,
    choiceDescriptions,
  };
}

function clamp01(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(1, n));
}

export function makeSafeDecision(
  provider: ProviderKind,
  model: string,
  latencyMs: number,
  modality: 'text' | 'vision' | 'multimodal' = 'text',
): DecisionResult {
  return {
    flagged: false,
    score: 0,
    categoryId: 'safe',
    categoryLabel: 'Safe',
    modality,
    provider,
    model,
    latencyMs,
    trace: {
      noulProbability: 0,
      intensityScore: 0,
      intensityLevel: INTENSITY_LEVELS[0],
      primaryChoice: 'safe',
      safeProbability: 1,
      probabilities: { safe: 1 },
    },
  };
}

/**
 * Calibrates the three System One typed outputs (`noul`, `score`, `choice`) into a single
 * reliable flagging decision that minimizes false positives on neutral/constructive content.
 */
export function calibrateDecision(
  raw: RawTypedAnswers,
  settings: CalmWebSettings,
  meta: {
    provider: ProviderKind;
    model: string;
    latencyMs: number;
    modality?: 'text' | 'vision' | 'multimodal';
  },
): DecisionResult {
  const enabled = getEnabledCategories(settings);
  if (enabled.length === 0) {
    return makeSafeDecision(meta.provider, meta.model, meta.latencyMs, meta.modality);
  }

  const noulProb = clamp01(raw.noulProbability);
  const intensity = clamp01(raw.intensityNormalized);
  const safeProb = clamp01(raw.choiceProbabilities.safe ?? (raw.primaryChoice === 'safe' ? 0.85 : 0.1));

  // Pick the highest-probability enabled negative category
  let topCat = enabled[0];
  let topCatProb = -1;
  for (const cat of enabled) {
    const prob = raw.choiceProbabilities[cat.id] ?? 0;
    if (prob > topCatProb) {
      topCatProb = prob;
      topCat = cat;
    }
  }

  const effectiveThreshold = topCat.threshold ?? settings.threshold;

  // Weighted calibrated negativity score combining all three System One primitives
  const combinedScore = clamp01(0.4 * noulProb + 0.4 * (1 - safeProb) + 0.2 * intensity);

  // Guard against false positives when choice strongly favors "safe"
  const choiceSupportsFlag =
    raw.primaryChoice !== 'safe' || noulProb >= Math.min(0.95, effectiveThreshold + 0.1);
  const noulSupportsFlag =
    noulProb >= Math.max(0.35, effectiveThreshold - 0.15) ||
    (1 - safeProb >= 0.85 && intensity >= 0.45);

  const flagged = combinedScore >= effectiveThreshold && choiceSupportsFlag && noulSupportsFlag;

  const trace: TypedDecisionTrace = {
    noulProbability: noulProb,
    intensityScore: intensity,
    intensityLevel: raw.intensityLevel || INTENSITY_LEVELS[0],
    primaryChoice: raw.primaryChoice || 'safe',
    safeProbability: safeProb,
    probabilities: raw.choiceProbabilities,
  };

  return {
    flagged,
    score: combinedScore,
    categoryId: flagged ? topCat.id : 'safe',
    categoryLabel: flagged ? topCat.label : 'Safe',
    modality: meta.modality ?? 'text',
    provider: meta.provider,
    model: meta.model,
    latencyMs: meta.latencyMs,
    trace,
  };
}

/**
 * Re-evaluates an existing DecisionResult against updated global or per-category thresholds
 * using the cached model probabilities — no model or API call needed.
 */
export function reapplyThreshold(
  result: DecisionResult,
  settings: CalmWebSettings,
): DecisionResult {
  const updated = calibrateDecision(
    {
      noulProbability: result.trace.noulProbability,
      intensityNormalized: result.trace.intensityScore,
      intensityLevel: result.trace.intensityLevel,
      primaryChoice: result.trace.primaryChoice,
      choiceProbabilities: result.trace.probabilities,
    },
    settings,
    {
      provider: result.provider,
      model: result.model,
      latencyMs: result.latencyMs,
      modality: result.modality,
    },
  );
  return { ...updated, cached: result.cached };
}

/**
 * Shared rubric header placed once at the top of a multi-item batch input so category
 * descriptions don't have to be repeated inside every item's choice question (~2-3x fewer tokens).
 */
export function buildSharedRubricHeader(settings: CalmWebSettings): string {
  const enabled = getEnabledCategories(settings);
  const lines: string[] = [
    'Category definitions for evaluating each numbered web content item below:',
  ];
  for (const cat of enabled) {
    lines.push(`- ${cat.id}: ${cat.label} — ${cat.description}`);
  }
  lines.push(
    '- safe: Neutral, informative, constructive, educational, everyday, humorous, or emotionally positive content.',
  );
  if (settings.customContext) {
    lines.push(`Additional user preference: ${settings.customContext}`);
  }
  return lines.join('\n');
}

export function buildCompactChoiceCriteria(settings: CalmWebSettings): Record<string, string> {
  const enabled = getEnabledCategories(settings);
  const criteria: Record<string, string> = {};
  for (const cat of enabled) {
    criteria[cat.id] = cat.label;
  }
  criteria.safe = 'Safe';
  return criteria;
}

export function formatBatchItemBlock(
  index: number,
  unit: ContentUnit,
  settings: CalmWebSettings,
): string {
  const cleaned = unit.text.trim().replace(/\s+/g, ' ').slice(0, settings.maxTextLength);
  const headerParts = [`Item ${index}`, unit.kind];
  if (unit.pageDomain) headerParts.push(unit.pageDomain);
  const lines = [`[${headerParts.join(' | ')}]`];
  if (unit.sourceUrl && unit.kind === 'link') {
    lines.push(`Link: ${unit.sourceUrl.slice(0, 140)}`);
  }
  if (cleaned) {
    lines.push(cleaned);
  }
  return lines.join('\n');
}

/**
 * Builds concise zero-shot visual prompts for local CLIP / SigLIP image & video frame classification.
 */
export function buildVisionPrompts(settings: CalmWebSettings): {
  safePrompts: string[];
  negativePrompts: Array<{ categoryId: string; label: string; prompt: string }>;
} {
  const enabled = getEnabledCategories(settings);
  const safePrompts = [
    'a calm, neutral, pleasant, everyday, or informative photograph or graphic',
    'nature, scenery, smiling people, clean design, food, animals, or peaceful art',
  ];

  const promptById: Record<string, string> = {
    ragebait: 'an angry, outrage-bait, provocative social media argument or sensationalist meme',
    anger: 'angry shouting people, violent conflict, hatred, or aggressive confrontation',
    frustration: 'frustrated, hostile, arguing, or visibly stressed angry people',
    sadness: 'a deeply sad, grieving, crying, tragic, or depressing scene',
    fear: 'a frightening, terrifying, alarming disaster, danger, or horror scene',
    disgust: 'a disgusting, graphic, grotesque, or repulsive unsettling image',
    hopelessness: 'a bleak, gloomy, desolate, despairing, or ruined catastrophic scene',
  };

  const negativePrompts = enabled.map((cat) => ({
    categoryId: cat.id,
    label: cat.label,
    prompt: promptById[cat.id] ?? `a disturbing image evoking ${cat.label.toLowerCase()}: ${cat.description.slice(0, 90)}`,
  }));

  return { safePrompts, negativePrompts };
}
