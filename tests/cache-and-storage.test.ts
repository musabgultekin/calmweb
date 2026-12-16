import { describe, expect, it } from 'vitest';
import {
  DecisionCache,
  buildUnitCacheKey,
  computeDecisionConfigSignature,
} from '../src/shared/cache';
import { DEFAULT_SETTINGS } from '../src/shared/defaults';
import { domainMatchesList, mergeWithDefaults, shouldScanDomain } from '../src/shared/storage';
import type { DecisionResult } from '../src/shared/types';

function mockResult(flagged: boolean): DecisionResult {
  return {
    flagged,
    score: flagged ? 0.9 : 0.1,
    categoryId: flagged ? 'ragebait' : 'safe',
    categoryLabel: flagged ? 'Ragebait & Provocation' : 'Safe',
    modality: 'text',
    provider: 'local-browser',
    model: 'kev-0.6b',
    latencyMs: 55,
    trace: {
      noulProbability: flagged ? 0.9 : 0.1,
      intensityScore: flagged ? 0.85 : 0.1,
      intensityLevel: flagged ? 'strongly provocative, hateful, or ragebait' : 'positive or neutral',
      primaryChoice: flagged ? 'ragebait' : 'safe',
      safeProbability: flagged ? 0.05 : 0.9,
      probabilities: { safe: flagged ? 0.05 : 0.9, ragebait: flagged ? 0.9 : 0.05 },
    },
  };
}

describe('DecisionCache and config signatures', () => {
  it('keeps config signature stable across visual and threshold changes, invalidates on model or context change', () => {
    const baseSig = computeDecisionConfigSignature(DEFAULT_SETTINGS);
    const blurOnlySig = computeDecisionConfigSignature({
      ...DEFAULT_SETTINGS,
      blurStrengthPx: 24,
      action: 'replace',
    });
    const thresholdSig = computeDecisionConfigSignature({
      ...DEFAULT_SETTINGS,
      threshold: 0.75,
    });
    const debugSig = computeDecisionConfigSignature({
      ...DEFAULT_SETTINGS,
      debugMode: true,
    });
    const contextSig = computeDecisionConfigSignature({
      ...DEFAULT_SETTINGS,
      customContext: 'Keep sports debates visible',
    });

    expect(blurOnlySig).toBe(baseSig);
    expect(thresholdSig).toBe(baseSig);
    expect(debugSig).toBe(baseSig);
    expect(contextSig).not.toBe(baseSig);
  });

  it('evicts oldest entry when LRU capacity is exceeded', () => {
    const cache = new DecisionCache(2, 60_000);
    const sig = computeDecisionConfigSignature(DEFAULT_SETTINGS);
    const k1 = buildUnitCacheKey({ id: '1', kind: 'text', text: 'first post text' }, sig);
    const k2 = buildUnitCacheKey({ id: '2', kind: 'text', text: 'second post text' }, sig);
    const k3 = buildUnitCacheKey({ id: '3', kind: 'text', text: 'third post text' }, sig);

    cache.set(k1, mockResult(true));
    cache.set(k2, mockResult(false));
    // Touch k1 so k2 becomes least-recently used
    expect(cache.get(k1)?.cached).toBe(true);
    cache.set(k3, mockResult(true));

    expect(cache.get(k1)).toBeDefined();
    expect(cache.get(k2)).toBeUndefined();
    expect(cache.get(k3)).toBeDefined();
  });
});

describe('Domain matching and settings sanitization', () => {
  it('matches subdomains safely without false substring matches', () => {
    expect(domainMatchesList('old.reddit.com', ['reddit.com'])).toBe(true);
    expect(domainMatchesList('reddit.com', ['reddit.com'])).toBe(true);
    expect(domainMatchesList('notreddit.com', ['reddit.com'])).toBe(false);
  });

  it('honors allowlist and blocklist modes', () => {
    const allowMode = {
      ...DEFAULT_SETTINGS,
      siteRuleMode: 'all-except-allowlist' as const,
      allowlist: ['github.com'],
    };
    expect(shouldScanDomain('x.com', allowMode)).toBe(true);
    expect(shouldScanDomain('gist.github.com', allowMode)).toBe(false);

    const blockMode = {
      ...DEFAULT_SETTINGS,
      siteRuleMode: 'only-blocklist' as const,
      blocklist: ['x.com', 'reddit.com'],
    };
    expect(shouldScanDomain('x.com', blockMode)).toBe(true);
    expect(shouldScanDomain('wikipedia.org', blockMode)).toBe(false);
  });

  it('sanitizes out-of-range settings safely', () => {
    const merged = mergeWithDefaults({
      threshold: 99,
      blurStrengthPx: -5,
      batchSize: 99,
      allowlist: ['https://WWW.GitHub.com/user/repo ', ''],
    });
    expect(merged.threshold).toBe(0.95);
    expect(merged.blurStrengthPx).toBe(4);
    expect(merged.batchingEnabled).toBe(true);
    expect(merged.batchSize).toBe(16);
    expect(merged.allowlist).toEqual(['github.com']);
  });
});
