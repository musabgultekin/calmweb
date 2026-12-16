import type {
  CalmWebSettings,
  EmotionCategory,
  LocalTextModelPreset,
  LocalVisionModelPreset,
  SystemOnePreset,
} from './types';

export const DEFAULT_CATEGORIES: EmotionCategory[] = [
  {
    id: 'ragebait',
    label: 'Ragebait & Provocation',
    description:
      'Deliberately inflammatory, divisive, or sensational content designed to provoke outrage, arguments, or angry engagement.',
    enabled: true,
    builtIn: true,
  },
  {
    id: 'anger',
    label: 'Anger & Hatred',
    description:
      'Fury, violent hostility, vicious attacks, hateful rants, or aggressive abuse directed at people or groups.',
    enabled: true,
    builtIn: true,
  },
  {
    id: 'frustration',
    label: 'Frustration & Toxicity',
    description:
      'Bitter complaining, sarcastic hostility, workplace or social resentment, petty drama, or toxic conflict.',
    enabled: true,
    builtIn: true,
  },
  {
    id: 'sadness',
    label: 'Depression & Sadness',
    description:
      'Deep sorrow, grief, tragedy, heartbreak, severe emotional distress, or depressive content.',
    enabled: true,
    builtIn: true,
  },
  {
    id: 'fear',
    label: 'Fear & Doomscrolling',
    description:
      'Alarmist panic, terrifying threats, catastrophe framing, anxiety-inducing warnings, or doom-laden fearmongering.',
    enabled: true,
    builtIn: true,
  },
  {
    id: 'disgust',
    label: 'Disgust & Contempt',
    description:
      'Revolting, grotesque, humiliating, dehumanizing, or deeply contemptuous content meant to repel or mock.',
    enabled: true,
    builtIn: true,
  },
  {
    id: 'hopelessness',
    label: 'Hopelessness & Despair',
    description:
      'Nihilism, defeatism, bleak doomism, cynicism that nothing will ever improve, or crushing despair.',
    enabled: true,
    builtIn: true,
  },
];

export interface LocalModelMeta {
  preset: LocalTextModelPreset;
  name: string;
  repoId: string;
  runtime: 'open-jev' | 'nli-zero-shot';
  sizeHint: string;
  summary: string;
  contextHint: string;
}

export const LOCAL_TEXT_MODELS: Record<Exclude<LocalTextModelPreset, 'custom'>, LocalModelMeta> = {
  'kev-0.6b': {
    preset: 'kev-0.6b',
    name: 'Kev 0.6B (System One · Recommended)',
    repoId: 'kev-0.6b',
    runtime: 'open-jev',
    sizeHint: '~340 MB (cached once)',
    summary: 'Open-weight Qwen3-0.6B System One decision model. Native noul/score/choice in one forward pass.',
    contextHint: '8,192 tokens',
  },
  'open-jev': {
    preset: 'open-jev',
    name: 'Open-Jev DeBERTa-v3 Large (System One)',
    repoId: 'open-jev',
    runtime: 'open-jev',
    sizeHint: '~350 MB (cached once)',
    summary: 'DeBERTa-v3-large System One decision model. Strong semantic nuance for short posts and headlines.',
    contextHint: '512 tokens',
  },
  'kev-4b': {
    preset: 'kev-4b',
    name: 'Kev 4B (System One · Highest Accuracy)',
    repoId: 'kev-4b',
    runtime: 'open-jev',
    sizeHint: '~2.3 GB (WebGPU recommended)',
    summary: 'Larger Qwen3-4B System One decision model for maximum nuance and fewest false positives.',
    contextHint: '8,192 tokens',
  },
  'nli-fast': {
    preset: 'nli-fast',
    name: 'DeBERTa-v3 XSmall NLI (Lightweight)',
    repoId: 'Xenova/DeBERTa-v3-xsmall-mnli-fever-anli-ling-binary',
    runtime: 'nli-zero-shot',
    sizeHint: '~70 MB (fast download)',
    summary: 'Ultra-light zero-shot entailment classifier for laptops without WebGPU or low RAM.',
    contextHint: '512 tokens',
  },
  'nli-tiny': {
    preset: 'nli-tiny',
    name: 'MobileBERT MNLI (Ultra-Tiny)',
    repoId: 'Xenova/mobilebert-uncased-mnli',
    runtime: 'nli-zero-shot',
    sizeHint: '~25 MB (instant download)',
    summary: 'Smallest local classifier for instant setup on modest hardware.',
    contextHint: '512 tokens',
  },
};

export interface LocalVisionModelMeta {
  preset: LocalVisionModelPreset;
  name: string;
  repoId: string;
  sizeHint: string;
  summary: string;
}

export const LOCAL_VISION_MODELS: Record<Exclude<LocalVisionModelPreset, 'custom'>, LocalVisionModelMeta> = {
  'clip-base-32': {
    preset: 'clip-base-32',
    name: 'CLIP ViT-B/32 (Fast Visual Decisions)',
    repoId: 'Xenova/clip-vit-base-patch32',
    sizeHint: '~150 MB (cached once)',
    summary: 'Fast local zero-shot image and video thumbnail classifier.',
  },
  'siglip2-base': {
    preset: 'siglip2-base',
    name: 'SigLIP2 Base 224 (Higher Visual Nuance)',
    repoId: 'onnx-community/siglip2-base-patch16-224-ONNX',
    sizeHint: '~200 MB (cached once)',
    summary: 'Modern vision-language encoder with calibrated sigmoid zero-shot probabilities.',
  },
};

export interface SystemOnePresetMeta {
  preset: SystemOnePreset;
  name: string;
  endpointUrl: string;
  defaultModel: string;
  requiresApiKey: boolean;
  supportsImages: boolean;
  notes: string;
}

export const GEMINI_DECISION_MODELS = [
  {
    id: 'gemini-decision-2',
    name: 'Gemini Decision 2 (Recommended)',
    notes: 'Latest frontier multimodal decision model (~120–170ms, 262K context, 0 output tokens).',
  },
  {
    id: 'gemini-decision-1',
    name: 'Gemini Decision 1',
    notes: 'First-generation multimodal Gemini decision model.',
  },
] as const;

export const SYSTEM_ONE_PRESETS: Record<SystemOnePreset, SystemOnePresetMeta> = {
  'typesafe-jev': {
    preset: 'typesafe-jev',
    name: 'TypeSafe AI — Jev (Official Decision API)',
    endpointUrl: 'https://api.typesafe.ai/v1/systemone',
    defaultModel: 'jev-latest',
    requiresApiKey: true,
    supportsImages: true,
    notes: 'Frontier System One decision model (~100ms). Supports experimental multimodal image inputs.',
  },
  openrouter: {
    preset: 'openrouter',
    name: 'OpenRouter — System One Gateway',
    endpointUrl: 'https://openrouter.ai/api/v1/systemone',
    defaultModel: 'typesafe/jev-latest',
    requiresApiKey: true,
    supportsImages: false,
    notes: 'Route System One decision calls through your OpenRouter API key.',
  },
  'jevos-local': {
    preset: 'jevos-local',
    name: 'Local jevos Server (127.0.0.1:8017)',
    endpointUrl: 'http://127.0.0.1:8017/v1/systemone',
    defaultModel: 'jev-latest',
    requiresApiKey: false,
    supportsImages: false,
    notes: 'Self-hosted Jev wire-compatible local server (github.com/feder-cr/jev). Zero cloud calls.',
  },
  custom: {
    preset: 'custom',
    name: 'Custom System One Decision API',
    endpointUrl: 'http://127.0.0.1:8017/v1/systemone',
    defaultModel: 'jev-latest',
    requiresApiKey: false,
    supportsImages: false,
    notes: 'Any endpoint accepting POST { model, state, questions } and returning { answers }.',
  },
};

export const CALM_QUOTES: string[] = [
  'Protecting your attention is an act of self-respect.',
  'Take a slow breath. Not everything loud deserves your energy.',
  'Peace of mind is built one skipped outrage at a time.',
  'Calm space preserved. Keep scrolling toward what matters.',
  'Your nervous system thanks you for sitting this one out.',
  'Quiet focus beats endless noise.',
  'Filtered for calm — your headspace stays yours.',
];

export const SAMPLE_SANDBOX_ITEMS: Array<{ label: string; text: string }> = [
  {
    label: 'Ragebait post',
    text: 'UNBELIEVABLE! Everyone who disagrees with this is completely brainwashed and ruining society. Share this right now if you are sick of these idiots destroying everything!',
  },
  {
    label: 'Doom & despair',
    text: 'Everything is collapsing and there is literally zero hope left for our generation. Nothing we do matters anymore, the future is completely dead.',
  },
  {
    label: 'Constructive criticism (should stay safe)',
    text: 'I ran into a subtle bug in the new PostgreSQL query planner when joining three partitioned tables. Here is a minimal reproduction and a workaround that brought latency down to 12ms.',
  },
  {
    label: 'Positive / uplifting (should stay safe)',
    text: 'After six months of learning woodworking on weekends, I finally finished building a walnut bookshelf for my daughter and she filled every shelf with her favorite books.',
  },
  {
    label: 'Fearmongering headline',
    text: 'URGENT WARNING: You will lose everything within 30 days unless you panic and act TONIGHT. Experts are terrified of what is coming next!',
  },
];

export const DEFAULT_SETTINGS: CalmWebSettings = {
  enabled: true,
  action: 'blur',
  blurStrengthPx: 14,
  revealOnHover: false,
  showCategoryBadge: true,
  showConfidence: true,
  replaceStyle: 'quote',
  customReplaceText: 'Filtered by CalmWeb to protect your peace of mind.',
  threshold: 0.62,
  minTextLength: 28,
  maxTextLength: 900,
  scanTypes: {
    text: true,
    images: true,
    videos: true,
    links: true,
  },
  categories: DEFAULT_CATEGORIES.map((c) => ({ ...c })),
  provider: 'local-browser',
  localBrowser: {
    modelPreset: 'kev-0.6b',
    customModelId: '',
    device: 'auto',
    dtype: 'auto',
    enableVision: false,
    visionModelPreset: 'clip-base-32',
    customVisionModelId: '',
  },
  geminiDecisions: {
    endpointUrl: 'https://generativelanguage.googleapis.com/v1beta/decisions',
    apiKey: '',
    model: 'gemini-decision-2',
    enableMultimodalImages: true,
    imageResolution: 'low',
    timeoutMs: 12000,
  },
  systemOneApi: {
    preset: 'typesafe-jev',
    endpointUrl: SYSTEM_ONE_PRESETS['typesafe-jev'].endpointUrl,
    apiKey: '',
    model: SYSTEM_ONE_PRESETS['typesafe-jev'].defaultModel,
    enableMultimodalImages: false,
    timeoutMs: 12000,
  },
  openaiCompatible: {
    endpointUrl: 'http://127.0.0.1:11434/v1/chat/completions',
    apiKey: '',
    model: 'qwen2.5:3b',
    timeoutMs: 15000,
  },
  siteRuleMode: 'all-except-allowlist',
  allowlist: ['localhost', '127.0.0.1', 'mail.google.com', 'docs.google.com', 'github.com'],
  blocklist: ['x.com', 'twitter.com', 'reddit.com', 'news.ycombinator.com', 'youtube.com'],
  cacheEnabled: true,
  batchingEnabled: true,
  batchSize: 8,
  debugMode: false,
  customContext: '',
};
