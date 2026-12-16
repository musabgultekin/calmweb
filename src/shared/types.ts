export type FlagAction = 'blur' | 'hide' | 'replace';

export type ReplaceStyle = 'quote' | 'custom' | 'minimal';

export type ProviderKind =
  | 'local-browser'
  | 'gemini-decisions'
  | 'system-one-api'
  | 'openai-compatible';

export type GeminiImageResolution = 'low' | 'medium' | 'high';

export type LocalTextModelPreset =
  | 'kev-0.6b'
  | 'open-jev'
  | 'kev-4b'
  | 'nli-fast'
  | 'nli-tiny'
  | 'custom';

export type LocalVisionModelPreset = 'clip-base-32' | 'siglip2-base' | 'custom';

export type LocalComputeDevice = 'auto' | 'webgpu' | 'wasm';
export type LocalDtype = 'auto' | 'q4f16' | 'q4' | 'fp16';

export type SystemOnePreset = 'typesafe-jev' | 'openrouter' | 'jevos-local' | 'custom';

export type ContentKind = 'text' | 'image' | 'video' | 'link';

export type SiteRuleMode = 'all-except-allowlist' | 'only-blocklist';

export interface EmotionCategory {
  id: string;
  label: string;
  description: string;
  enabled: boolean;
  /** Optional per-category threshold override (0.1 - 0.95). Undefined uses global threshold. */
  threshold?: number;
  builtIn?: boolean;
}

export interface LocalBrowserConfig {
  modelPreset: LocalTextModelPreset;
  customModelId: string;
  device: LocalComputeDevice;
  dtype: LocalDtype;
  enableVision: boolean;
  visionModelPreset: LocalVisionModelPreset;
  customVisionModelId: string;
}

export interface GeminiDecisionsConfig {
  endpointUrl: string;
  apiKey: string;
  model: string;
  enableMultimodalImages: boolean;
  imageResolution: GeminiImageResolution;
  timeoutMs: number;
}

export interface SystemOneApiConfig {
  preset: SystemOnePreset;
  endpointUrl: string;
  apiKey: string;
  model: string;
  enableMultimodalImages: boolean;
  timeoutMs: number;
}

export interface OpenAiCompatibleConfig {
  endpointUrl: string;
  apiKey: string;
  model: string;
  timeoutMs: number;
}

export interface ScanTypesConfig {
  text: boolean;
  images: boolean;
  videos: boolean;
  links: boolean;
}

export interface CalmWebSettings {
  enabled: boolean;
  action: FlagAction;
  blurStrengthPx: number;
  revealOnHover: boolean;
  showCategoryBadge: boolean;
  showConfidence: boolean;
  replaceStyle: ReplaceStyle;
  customReplaceText: string;
  /** Global calibrated probability threshold (0.1 - 0.95) to flag content. */
  threshold: number;
  /** Minimum characters required before evaluating a text or link node. */
  minTextLength: number;
  /** Maximum characters sent to the decision model per content unit. */
  maxTextLength: number;
  scanTypes: ScanTypesConfig;
  categories: EmotionCategory[];
  provider: ProviderKind;
  localBrowser: LocalBrowserConfig;
  geminiDecisions: GeminiDecisionsConfig;
  systemOneApi: SystemOneApiConfig;
  openaiCompatible: OpenAiCompatibleConfig;
  siteRuleMode: SiteRuleMode;
  allowlist: string[];
  blocklist: string[];
  cacheEnabled: boolean;
  /** Combine multiple visible items into one multi-question Decision API call (cheaper & faster). */
  batchingEnabled: boolean;
  /** Maximum items combined in a single Decision API call (2 - 16). */
  batchSize: number;
  /** Enables verbose console & in-extension diagnostic logging (never logs API keys). */
  debugMode: boolean;
  /** Custom framing instruction appended to the decision prompt (optional). */
  customContext: string;
}

export type DebugLogLevel = 'info' | 'warn' | 'error';

export interface DebugLogEntry {
  ts: number;
  source: 'content' | 'background' | 'offscreen';
  level: DebugLogLevel;
  message: string;
  data?: Record<string, unknown>;
}

export interface ContentUnit {
  id: string;
  kind: ContentKind;
  text: string;
  /** Optional base64 data URL (data:image/jpeg;base64,...) or http(s) URL for visual evaluation. */
  imageDataUrl?: string;
  imageUrl?: string;
  /** Optional link destination or media metadata for richer context. */
  sourceUrl?: string;
  pageDomain?: string;
}

export interface TypedDecisionTrace {
  /** P(content provokes negative emotions) from the `noul` primitive (0..1). */
  noulProbability: number;
  /** Normalized negativity intensity from the `score` primitive (0..1). */
  intensityScore: number;
  /** Closest intensity rubric level label. */
  intensityLevel: string;
  /** Selected label from the `choice` primitive (category id or 'safe'). */
  primaryChoice: string;
  /** Probability assigned to 'safe' in the `choice` distribution. */
  safeProbability: number;
  /** Full calibrated probability distribution across all candidate choices. */
  probabilities: Record<string, number>;
}

export interface DecisionResult {
  flagged: boolean;
  /** Calibrated overall negativity score (0..1) compared against threshold. */
  score: number;
  /** Top detected negative category id, or 'safe' when unflagged. */
  categoryId: string;
  /** Human-readable category label. */
  categoryLabel: string;
  /** Brief transparent explanation (e.g. from vision vs text decision). */
  modality: 'text' | 'vision' | 'multimodal';
  provider: ProviderKind;
  model: string;
  latencyMs: number;
  cached?: boolean;
  trace: TypedDecisionTrace;
}

export type ModelRuntimeState = 'idle' | 'loading' | 'ready' | 'error';

export interface ModelStatus {
  state: ModelRuntimeState;
  provider: ProviderKind;
  model: string;
  device?: string;
  dtype?: string;
  progress: number;
  loadedBytes?: number;
  totalBytes?: number;
  visionState?: ModelRuntimeState;
  visionModel?: string;
  visionProgress?: number;
  error?: string;
  updatedAt: number;
}

export interface PageStats {
  tabId: number;
  domain: string;
  scanned: number;
  flagged: number;
  revealed: number;
  byCategory: Record<string, number>;
  avgLatencyMs: number;
  lastUpdated: number;
}

export type ExtensionMessage =
  | { type: 'CLASSIFY_UNIT'; unit: ContentUnit; bypassCache?: boolean }
  | { type: 'CLASSIFY_BATCH'; units: ContentUnit[] }
  | { type: 'GET_SETTINGS' }
  | { type: 'SAVE_SETTINGS'; settings: CalmWebSettings }
  | { type: 'RESET_SETTINGS' }
  | { type: 'GET_MODEL_STATUS' }
  | { type: 'PRELOAD_LOCAL_MODEL' }
  | { type: 'CLEAR_CACHE' }
  | { type: 'GET_DEBUG_LOGS' }
  | { type: 'CLEAR_DEBUG_LOGS' }
  | { type: 'APPEND_DEBUG_LOG'; entry: Omit<DebugLogEntry, 'ts'> }
  | { type: 'GET_PAGE_STATS'; tabId?: number }
  | { type: 'REPORT_PAGE_STATS'; stats: Omit<PageStats, 'tabId'> }
  | { type: 'TOGGLE_REVEAL_ALL'; tabId?: number; revealed: boolean }
  | { type: 'RESCAN_TAB'; tabId?: number }
  | { type: 'TEST_PROVIDER'; text: string; imageDataUrl?: string; settingsOverride?: CalmWebSettings }
  | {
      type: 'OFFSCREEN_CLASSIFY';
      target: 'offscreen';
      unit: ContentUnit;
      settings: CalmWebSettings;
    }
  | {
      type: 'OFFSCREEN_PRELOAD';
      target: 'offscreen';
      settings: CalmWebSettings;
    }
  | {
      type: 'OFFSCREEN_DISPOSE';
      target: 'offscreen';
    }
  | {
      type: 'OFFSCREEN_STATUS_UPDATE';
      status: ModelStatus;
    }
  | {
      type: 'SETTINGS_UPDATED';
      settings: CalmWebSettings;
    };
