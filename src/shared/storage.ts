import { DEFAULT_CATEGORIES, DEFAULT_SETTINGS } from './defaults';
import type { CalmWebSettings, EmotionCategory } from './types';

export const SETTINGS_STORAGE_KEY = 'calmweb_settings_v1';

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.max(min, Math.min(max, value));
}

function sanitizeDomain(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/^www\./, '')
    .replace(/\/.*$/, '');
}

export function sanitizeDomainList(list: unknown): string[] {
  if (!Array.isArray(list)) return [];
  const unique = new Set<string>();
  for (const item of list) {
    if (typeof item !== 'string') continue;
    const cleaned = sanitizeDomain(item);
    if (cleaned) unique.add(cleaned);
  }
  return Array.from(unique);
}

function sanitizeCategories(input: unknown): EmotionCategory[] {
  if (!Array.isArray(input) || input.length === 0) {
    return DEFAULT_CATEGORIES.map((c) => ({ ...c }));
  }
  const seen = new Set<string>();
  const result: EmotionCategory[] = [];
  for (const raw of input) {
    if (!raw || typeof raw !== 'object') continue;
    const item = raw as Partial<EmotionCategory>;
    const id = typeof item.id === 'string' ? item.id.trim().toLowerCase().replace(/[^a-z0-9_-]/g, '') : '';
    const label = typeof item.label === 'string' ? item.label.trim() : '';
    const description = typeof item.description === 'string' ? item.description.trim() : '';
    if (!id || !label || id === 'safe' || seen.has(id)) continue;
    seen.add(id);
    result.push({
      id,
      label,
      description: description || label,
      enabled: item.enabled !== false,
      threshold:
        typeof item.threshold === 'number' && Number.isFinite(item.threshold)
          ? clamp(item.threshold, 0.1, 0.95)
          : undefined,
      builtIn: Boolean(item.builtIn),
    });
  }
  return result.length > 0 ? result : DEFAULT_CATEGORIES.map((c) => ({ ...c }));
}

export function mergeWithDefaults(partial: unknown): CalmWebSettings {
  const input = partial && typeof partial === 'object' ? (partial as Partial<CalmWebSettings>) : {};
  const d = DEFAULT_SETTINGS;

  return {
    enabled: typeof input.enabled === 'boolean' ? input.enabled : d.enabled,
    action: input.action === 'blur' || input.action === 'hide' || input.action === 'replace' ? input.action : d.action,
    blurStrengthPx: clamp(Number(input.blurStrengthPx ?? d.blurStrengthPx), 4, 32),
    revealOnHover: typeof input.revealOnHover === 'boolean' ? input.revealOnHover : d.revealOnHover,
    showCategoryBadge:
      typeof input.showCategoryBadge === 'boolean' ? input.showCategoryBadge : d.showCategoryBadge,
    showConfidence: typeof input.showConfidence === 'boolean' ? input.showConfidence : d.showConfidence,
    replaceStyle:
      input.replaceStyle === 'quote' || input.replaceStyle === 'custom' || input.replaceStyle === 'minimal'
        ? input.replaceStyle
        : d.replaceStyle,
    customReplaceText:
      typeof input.customReplaceText === 'string' && input.customReplaceText.trim()
        ? input.customReplaceText.trim()
        : d.customReplaceText,
    threshold: clamp(Number(input.threshold ?? d.threshold), 0.1, 0.95),
    minTextLength: clamp(Math.round(Number(input.minTextLength ?? d.minTextLength)), 10, 300),
    maxTextLength: clamp(Math.round(Number(input.maxTextLength ?? d.maxTextLength)), 120, 4000),
    scanTypes: {
      text: input.scanTypes?.text ?? d.scanTypes.text,
      images: input.scanTypes?.images ?? d.scanTypes.images,
      videos: input.scanTypes?.videos ?? d.scanTypes.videos,
      links: input.scanTypes?.links ?? d.scanTypes.links,
    },
    categories: sanitizeCategories(input.categories),
    provider:
      input.provider === 'local-browser' ||
      input.provider === 'gemini-decisions' ||
      input.provider === 'system-one-api' ||
      input.provider === 'openai-compatible'
        ? input.provider
        : d.provider,
    localBrowser: {
      ...d.localBrowser,
      ...(input.localBrowser ?? {}),
    },
    geminiDecisions: {
      ...d.geminiDecisions,
      ...(input.geminiDecisions ?? {}),
      imageResolution:
        input.geminiDecisions?.imageResolution === 'low' ||
        input.geminiDecisions?.imageResolution === 'medium' ||
        input.geminiDecisions?.imageResolution === 'high'
          ? input.geminiDecisions.imageResolution
          : d.geminiDecisions.imageResolution,
      timeoutMs: clamp(
        Number(input.geminiDecisions?.timeoutMs ?? d.geminiDecisions.timeoutMs),
        2000,
        60000,
      ),
    },
    systemOneApi: {
      ...d.systemOneApi,
      ...(input.systemOneApi ?? {}),
      timeoutMs: clamp(Number(input.systemOneApi?.timeoutMs ?? d.systemOneApi.timeoutMs), 2000, 60000),
    },
    openaiCompatible: {
      ...d.openaiCompatible,
      ...(input.openaiCompatible ?? {}),
      timeoutMs: clamp(
        Number(input.openaiCompatible?.timeoutMs ?? d.openaiCompatible.timeoutMs),
        2000,
        60000,
      ),
    },
    siteRuleMode:
      input.siteRuleMode === 'all-except-allowlist' || input.siteRuleMode === 'only-blocklist'
        ? input.siteRuleMode
        : d.siteRuleMode,
    allowlist: input.allowlist ? sanitizeDomainList(input.allowlist) : [...d.allowlist],
    blocklist: input.blocklist ? sanitizeDomainList(input.blocklist) : [...d.blocklist],
    cacheEnabled: typeof input.cacheEnabled === 'boolean' ? input.cacheEnabled : d.cacheEnabled,
    batchingEnabled:
      typeof input.batchingEnabled === 'boolean' ? input.batchingEnabled : d.batchingEnabled,
    batchSize: clamp(Math.round(Number(input.batchSize ?? d.batchSize)), 2, 16),
    debugMode: typeof input.debugMode === 'boolean' ? input.debugMode : d.debugMode,
    customContext: typeof input.customContext === 'string' ? input.customContext.trim().slice(0, 400) : '',
  };
}

/** Matches `example.com` against both `example.com` and `sub.example.com`. */
export function domainMatchesList(hostname: string, list: string[]): boolean {
  const host = sanitizeDomain(hostname);
  if (!host) return false;
  return list.some((entry) => {
    const clean = sanitizeDomain(entry);
    if (!clean) return false;
    return host === clean || host.endsWith(`.${clean}`);
  });
}

export function shouldScanDomain(hostname: string, settings: CalmWebSettings): boolean {
  if (!settings.enabled) return false;
  if (!hostname) return false;
  if (settings.siteRuleMode === 'all-except-allowlist') {
    return !domainMatchesList(hostname, settings.allowlist);
  }
  return domainMatchesList(hostname, settings.blocklist);
}

export async function loadSettings(): Promise<CalmWebSettings> {
  const stored = await chrome.storage.local.get(SETTINGS_STORAGE_KEY);
  return mergeWithDefaults(stored[SETTINGS_STORAGE_KEY]);
}

export async function saveSettings(settings: CalmWebSettings): Promise<CalmWebSettings> {
  const clean = mergeWithDefaults(settings);
  await chrome.storage.local.set({ [SETTINGS_STORAGE_KEY]: clean });
  return clean;
}

export async function resetSettings(): Promise<CalmWebSettings> {
  const fresh = mergeWithDefaults(DEFAULT_SETTINGS);
  await chrome.storage.local.set({ [SETTINGS_STORAGE_KEY]: fresh });
  return fresh;
}
