import type { CalmWebSettings, ContentUnit, DecisionResult } from './types';

/** Fast non-cryptographic 64-bit-ish FNV-1a hex hash for cache keys. */
export function hashString(input: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < input.length; i += 1) {
    const ch = input.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= ch + i;
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return `${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}`;
}

/**
 * Produces a stable signature of the settings fields that affect raw model probabilities.
 * Changing display-only settings or flagging thresholds does NOT invalidate cache, because
 * thresholds are re-applied locally against cached probabilities.
 */
export function computeDecisionConfigSignature(settings: CalmWebSettings): string {
  const enabledCategories = settings.categories
    .filter((c) => c.enabled)
    .map((c) => `${c.id}:${c.description}`)
    .sort()
    .join('|');

  const providerKey =
    settings.provider === 'local-browser'
      ? `local:${settings.localBrowser.modelPreset}:${settings.localBrowser.customModelId}:${settings.localBrowser.enableVision}:${settings.localBrowser.visionModelPreset}`
      : settings.provider === 'gemini-decisions'
        ? `gemini:${settings.geminiDecisions.endpointUrl}:${settings.geminiDecisions.model}:${settings.geminiDecisions.enableMultimodalImages}:${settings.geminiDecisions.imageResolution}`
        : settings.provider === 'system-one-api'
          ? `sys1:${settings.systemOneApi.endpointUrl}:${settings.systemOneApi.model}:${settings.systemOneApi.enableMultimodalImages}`
          : `oai:${settings.openaiCompatible.endpointUrl}:${settings.openaiCompatible.model}`;

  return hashString(`${providerKey}|ctx=${settings.customContext}|cats=${enabledCategories}`);
}

export function buildUnitCacheKey(unit: ContentUnit, configSig: string): string {
  const normalizedText = unit.text.trim().replace(/\s+/g, ' ').slice(0, 1200);
  const imagePart = unit.imageDataUrl
    ? hashString(unit.imageDataUrl.slice(0, 2048) + unit.imageDataUrl.length)
    : unit.imageUrl ?? '';
  return `${configSig}:${unit.kind}:${hashString(`${normalizedText}||${imagePart}`)}`;
}

export class DecisionCache {
  private readonly store = new Map<string, { value: DecisionResult; expiresAt: number }>();

  constructor(
    private readonly maxEntries = 1000,
    private readonly ttlMs = 30 * 60 * 1000,
  ) {}

  get(key: string): DecisionResult | undefined {
    const entry = this.store.get(key);
    if (!entry) return undefined;
    if (Date.now() > entry.expiresAt) {
      this.store.delete(key);
      return undefined;
    }
    // Refresh LRU order
    this.store.delete(key);
    this.store.set(key, entry);
    return { ...entry.value, cached: true, latencyMs: 0 };
  }

  set(key: string, value: DecisionResult): void {
    if (this.store.has(key)) {
      this.store.delete(key);
    } else if (this.store.size >= this.maxEntries) {
      const oldestKey = this.store.keys().next().value;
      if (oldestKey !== undefined) {
        this.store.delete(oldestKey);
      }
    }
    this.store.set(key, { value, expiresAt: Date.now() + this.ttlMs });
  }

  clear(): void {
    this.store.clear();
  }

  get size(): number {
    return this.store.size;
  }
}
