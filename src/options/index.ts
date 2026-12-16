import {
  GEMINI_DECISION_MODELS,
  LOCAL_TEXT_MODELS,
  LOCAL_VISION_MODELS,
  SAMPLE_SANDBOX_ITEMS,
  SYSTEM_ONE_PRESETS,
} from '../shared/defaults';
import { SETTINGS_STORAGE_KEY, mergeWithDefaults, sanitizeDomainList } from '../shared/storage';
import type {
  CalmWebSettings,
  DebugLogEntry,
  DecisionResult,
  ExtensionMessage,
  FlagAction,
  GeminiImageResolution,
  LocalComputeDevice,
  LocalDtype,
  LocalTextModelPreset,
  LocalVisionModelPreset,
  ModelStatus,
  ProviderKind,
  ReplaceStyle,
  SiteRuleMode,
  SystemOnePreset,
} from '../shared/types';

let settings: CalmWebSettings;
let sandboxImageDataUrl: string | undefined;
let toastTimer: number | null = null;

function el<T extends HTMLElement>(id: string): T {
  const node = document.getElementById(id);
  if (!node) throw new Error(`Missing element #${id}`);
  return node as T;
}

async function send<T>(message: ExtensionMessage): Promise<T> {
  return chrome.runtime.sendMessage(message) as Promise<T>;
}

function showToast(text: string): void {
  const toast = el<HTMLDivElement>('toast');
  toast.textContent = text;
  toast.hidden = false;
  if (toastTimer !== null) window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    toast.hidden = true;
  }, 1900);
}

function formatBytes(bytes?: number): string {
  if (!bytes || bytes <= 0) return '';
  const mb = bytes / (1024 * 1024);
  return mb >= 1024 ? `${(mb / 1024).toFixed(2)} GB` : `${mb.toFixed(0)} MB`;
}

async function persist(toastText = 'Settings saved'): Promise<void> {
  const resp = await send<{ ok: boolean; settings?: CalmWebSettings; error?: string }>({
    type: 'SAVE_SETTINGS',
    settings,
  });
  if (resp.ok && resp.settings) {
    settings = resp.settings;
    showToast(toastText);
  } else if (resp.error) {
    showToast(`Error: ${resp.error}`);
  }
}

function populateStaticSelects(): void {
  const localSelect = el<HTMLSelectElement>('local-model-preset');
  localSelect.replaceChildren();
  for (const meta of Object.values(LOCAL_TEXT_MODELS)) {
    const opt = document.createElement('option');
    opt.value = meta.preset;
    opt.textContent = `${meta.name} — ${meta.sizeHint}`;
    localSelect.appendChild(opt);
  }
  const customOpt = document.createElement('option');
  customOpt.value = 'custom';
  customOpt.textContent = 'Custom Hugging Face ONNX Model ID…';
  localSelect.appendChild(customOpt);

  const visionSelect = el<HTMLSelectElement>('local-vision-preset');
  visionSelect.replaceChildren();
  for (const meta of Object.values(LOCAL_VISION_MODELS)) {
    const opt = document.createElement('option');
    opt.value = meta.preset;
    opt.textContent = `${meta.name} — ${meta.sizeHint}`;
    visionSelect.appendChild(opt);
  }
  const customVis = document.createElement('option');
  customVis.value = 'custom';
  customVis.textContent = 'Custom Vision ONNX Repo ID…';
  visionSelect.appendChild(customVis);

  const geminiSelect = el<HTMLSelectElement>('gemini-model');
  geminiSelect.replaceChildren();
  for (const m of GEMINI_DECISION_MODELS) {
    const opt = document.createElement('option');
    opt.value = m.id;
    opt.textContent = m.name;
    geminiSelect.appendChild(opt);
  }

  const sys1Select = el<HTMLSelectElement>('sys1-preset');
  sys1Select.replaceChildren();
  for (const meta of Object.values(SYSTEM_ONE_PRESETS)) {
    const opt = document.createElement('option');
    opt.value = meta.preset;
    opt.textContent = meta.name;
    sys1Select.appendChild(opt);
  }

  const sampleBar = el<HTMLDivElement>('sandbox-samples');
  sampleBar.replaceChildren();
  for (const item of SAMPLE_SANDBOX_ITEMS) {
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = 'sample-chip';
    chip.textContent = item.label;
    chip.addEventListener('click', () => {
      el<HTMLTextAreaElement>('sandbox-input').value = item.text;
    });
    sampleBar.appendChild(chip);
  }
  el<HTMLTextAreaElement>('sandbox-input').value = SAMPLE_SANDBOX_ITEMS[0].text;
}

function renderProviderSectionVisibility(): void {
  document.querySelectorAll<HTMLLabelElement>('.provider-card').forEach((card) => {
    const isSelected = card.dataset.provider === settings.provider;
    card.classList.toggle('selected', isSelected);
    const radio = card.querySelector<HTMLInputElement>('input[type="radio"]');
    if (radio) radio.checked = isSelected;
  });

  el<HTMLDivElement>('section-local-browser').hidden = settings.provider !== 'local-browser';
  el<HTMLDivElement>('section-gemini-decisions').hidden = settings.provider !== 'gemini-decisions';
  el<HTMLDivElement>('section-system-one-api').hidden = settings.provider !== 'system-one-api';
  el<HTMLDivElement>('section-openai-compatible').hidden = settings.provider !== 'openai-compatible';
}

function renderLocalModelDetails(): void {
  const preset = settings.localBrowser.modelPreset;
  el<HTMLDivElement>('local-custom-model-wrap').hidden = preset !== 'custom';
  const summaryEl = el<HTMLElement>('local-model-summary');
  if (preset === 'custom') {
    summaryEl.textContent = 'Enter any ONNX open-jev / kev or zero-shot NLI repo on Hugging Face.';
  } else {
    const meta = LOCAL_TEXT_MODELS[preset];
    summaryEl.textContent = `${meta.summary} (${meta.contextHint})`;
  }

  const visionEnabled = settings.localBrowser.enableVision;
  el<HTMLDivElement>('local-vision-config').hidden = !visionEnabled;
  const vPreset = settings.localBrowser.visionModelPreset;
  el<HTMLDivElement>('local-custom-vision-wrap').hidden = vPreset !== 'custom';
  el<HTMLElement>('local-vision-summary').textContent =
    vPreset === 'custom' ? 'Any zero-shot-image-classification ONNX model.' : LOCAL_VISION_MODELS[vPreset].summary;
}

function renderCategories(): void {
  const list = el<HTMLDivElement>('categories-list');
  list.replaceChildren();

  settings.categories.forEach((cat, idx) => {
    const card = document.createElement('div');
    card.className = `cat-card${cat.enabled ? '' : ' disabled'}`;

    const top = document.createElement('div');
    top.className = 'cat-top';

    const titleRow = document.createElement('label');
    titleRow.className = 'cat-title-row';

    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.checked = cat.enabled;
    checkbox.addEventListener('change', () => {
      settings.categories[idx].enabled = checkbox.checked;
      card.classList.toggle('disabled', !checkbox.checked);
      void persist('Category updated');
    });

    const strong = document.createElement('strong');
    strong.textContent = cat.label;

    const idTag = document.createElement('span');
    idTag.className = 'cat-id';
    idTag.textContent = `(${cat.id})`;

    titleRow.append(checkbox, strong, idTag);
    top.appendChild(titleRow);

    const actions = document.createElement('div');
    actions.className = 'inline-row';

    const threshInput = document.createElement('input');
    threshInput.type = 'number';
    threshInput.min = '15';
    threshInput.max = '95';
    threshInput.style.width = '116px';
    threshInput.placeholder = `Default (${Math.round(settings.threshold * 100)}%)`;
    threshInput.value = cat.threshold !== undefined ? String(Math.round(cat.threshold * 100)) : '';
    threshInput.title = 'Optional per-category threshold override (%)';
    threshInput.addEventListener('change', () => {
      const val = Number(threshInput.value);
      settings.categories[idx].threshold =
        threshInput.value.trim() && Number.isFinite(val) ? Math.max(0.15, Math.min(0.95, val / 100)) : undefined;
      void persist('Threshold updated');
    });
    actions.appendChild(threshInput);

    if (!cat.builtIn) {
      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'btn-danger btn-sm';
      delBtn.textContent = 'Remove';
      delBtn.addEventListener('click', () => {
        settings.categories.splice(idx, 1);
        renderCategories();
        void persist('Category removed');
      });
      actions.appendChild(delBtn);
    }

    top.appendChild(actions);

    const descInput = document.createElement('input');
    descInput.type = 'text';
    descInput.value = cat.description;
    descInput.placeholder = 'Criteria sent to the decision model...';
    descInput.addEventListener('change', () => {
      settings.categories[idx].description = descInput.value.trim() || cat.label;
      void persist('Criteria updated');
    });

    card.append(top, descInput);
    list.appendChild(card);
  });
}

function renderAllFields(): void {
  renderProviderSectionVisibility();

  el<HTMLSelectElement>('local-model-preset').value = settings.localBrowser.modelPreset;
  el<HTMLInputElement>('local-custom-model-id').value = settings.localBrowser.customModelId;
  el<HTMLSelectElement>('local-device').value = settings.localBrowser.device;
  el<HTMLSelectElement>('local-dtype').value = settings.localBrowser.dtype;
  el<HTMLInputElement>('local-enable-vision').checked = settings.localBrowser.enableVision;
  el<HTMLSelectElement>('local-vision-preset').value = settings.localBrowser.visionModelPreset;
  el<HTMLInputElement>('local-custom-vision-id').value = settings.localBrowser.customVisionModelId;
  renderLocalModelDetails();

  const gModel = settings.geminiDecisions.model || 'gemini-decision-2';
  const gSelect = el<HTMLSelectElement>('gemini-model');
  if (!Array.from(gSelect.options).some((o) => o.value === gModel)) {
    const custom = document.createElement('option');
    custom.value = gModel;
    custom.textContent = gModel;
    gSelect.appendChild(custom);
  }
  gSelect.value = gModel;
  const gMeta = GEMINI_DECISION_MODELS.find((m) => m.id === gModel);
  el<HTMLElement>('gemini-model-notes').textContent =
    gMeta?.notes ?? 'Custom Gemini Decisions model identifier.';
  el<HTMLInputElement>('gemini-apikey').value = settings.geminiDecisions.apiKey;
  el<HTMLInputElement>('gemini-endpoint').value = settings.geminiDecisions.endpointUrl;
  el<HTMLInputElement>('gemini-timeout').value = String(settings.geminiDecisions.timeoutMs);
  el<HTMLInputElement>('gemini-multimodal').checked = settings.geminiDecisions.enableMultimodalImages;
  el<HTMLSelectElement>('gemini-resolution').value = settings.geminiDecisions.imageResolution;
  el<HTMLDivElement>('gemini-resolution-wrap').hidden = !settings.geminiDecisions.enableMultimodalImages;

  el<HTMLSelectElement>('sys1-preset').value = settings.systemOneApi.preset;
  el<HTMLElement>('sys1-preset-notes').textContent = SYSTEM_ONE_PRESETS[settings.systemOneApi.preset].notes;
  el<HTMLInputElement>('sys1-model').value = settings.systemOneApi.model;
  el<HTMLInputElement>('sys1-endpoint').value = settings.systemOneApi.endpointUrl;
  el<HTMLInputElement>('sys1-apikey').value = settings.systemOneApi.apiKey;
  el<HTMLInputElement>('sys1-timeout').value = String(settings.systemOneApi.timeoutMs);
  el<HTMLInputElement>('sys1-multimodal').checked = settings.systemOneApi.enableMultimodalImages;

  el<HTMLInputElement>('oai-endpoint').value = settings.openaiCompatible.endpointUrl;
  el<HTMLInputElement>('oai-model').value = settings.openaiCompatible.model;
  el<HTMLInputElement>('oai-apikey').value = settings.openaiCompatible.apiKey;
  el<HTMLInputElement>('oai-timeout').value = String(settings.openaiCompatible.timeoutMs);

  const pct = Math.round(settings.threshold * 100);
  el<HTMLInputElement>('global-threshold').value = String(pct);
  el<HTMLElement>('global-threshold-label').textContent = `${pct}%`;
  el<HTMLInputElement>('cache-enabled').checked = settings.cacheEnabled;
  el<HTMLInputElement>('batching-enabled').checked = settings.batchingEnabled;
  el<HTMLSelectElement>('batch-size').value = String(settings.batchSize);
  el<HTMLElement>('batch-size-wrap').hidden = !settings.batchingEnabled;
  el<HTMLInputElement>('debug-mode').checked = settings.debugMode;
  el<HTMLDivElement>('debug-log-card').hidden = !settings.debugMode;
  el<HTMLInputElement>('custom-context').value = settings.customContext;

  el<HTMLSelectElement>('action-mode').value = settings.action;
  el<HTMLInputElement>('blur-strength').value = String(settings.blurStrengthPx);
  el<HTMLElement>('blur-strength-label').textContent = `${settings.blurStrengthPx}px`;
  el<HTMLDivElement>('blur-preview-content').style.filter = `blur(${settings.blurStrengthPx}px)`;
  el<HTMLSelectElement>('replace-style').value = settings.replaceStyle;
  el<HTMLInputElement>('custom-replace-text').value = settings.customReplaceText;
  el<HTMLInputElement>('reveal-on-hover').checked = settings.revealOnHover;
  el<HTMLInputElement>('show-category-badge').checked = settings.showCategoryBadge;
  el<HTMLInputElement>('show-confidence').checked = settings.showConfidence;

  el<HTMLInputElement>('scan-text').checked = settings.scanTypes.text;
  el<HTMLInputElement>('scan-links').checked = settings.scanTypes.links;
  el<HTMLInputElement>('scan-images').checked = settings.scanTypes.images;
  el<HTMLInputElement>('scan-videos').checked = settings.scanTypes.videos;
  el<HTMLInputElement>('min-text-length').value = String(settings.minTextLength);
  el<HTMLInputElement>('max-text-length').value = String(settings.maxTextLength);

  el<HTMLSelectElement>('site-rule-mode').value = settings.siteRuleMode;
  el<HTMLTextAreaElement>('allowlist-text').value = settings.allowlist.join('\n');
  el<HTMLTextAreaElement>('blocklist-text').value = settings.blocklist.join('\n');

  renderCategories();
}

function renderStatus(status: ModelStatus, cacheSize: number): void {
  const dot = el<HTMLSpanElement>('sidebar-dot');
  const txt = el<HTMLSpanElement>('sidebar-status-text');
  dot.dataset.state = status.state;
  const shortModel = status.model.split('/').pop() || status.model;
  txt.textContent =
    status.state === 'loading'
      ? `Loading ${shortModel} (${status.progress}%)`
      : status.state === 'ready'
        ? `Ready · ${shortModel}`
        : status.state === 'error'
          ? 'Model error'
          : `Idle · ${shortModel}`;

  el<HTMLElement>('cache-stats').textContent = `${cacheSize} cached decisions`;

  const progressBox = el<HTMLDivElement>('local-progress-box');
  const errorBox = el<HTMLDivElement>('local-error-box');
  if (status.provider === 'local-browser' && status.state === 'loading') {
    progressBox.hidden = false;
    el<HTMLDivElement>('local-progress-bar').style.width = `${status.progress}%`;
    const bytes =
      status.loadedBytes && status.totalBytes
        ? ` · ${formatBytes(status.loadedBytes)} / ${formatBytes(status.totalBytes)}`
        : '';
    el<HTMLDivElement>('local-progress-text').textContent = `Downloading ${status.model} (${status.progress}%${bytes})`;
  } else {
    progressBox.hidden = true;
  }

  if (status.provider === 'local-browser' && status.state === 'error' && status.error) {
    errorBox.hidden = false;
    errorBox.textContent = status.error;
  } else {
    errorBox.hidden = true;
  }
}

function renderSandboxResult(result: DecisionResult): void {
  const box = el<HTMLDivElement>('sandbox-result');
  box.hidden = false;

  const banner = el<HTMLDivElement>('sandbox-verdict');
  banner.className = `verdict-banner ${result.flagged ? 'flagged' : 'safe'}`;
  const scorePct = Math.round(result.score * 100);
  banner.replaceChildren();

  const left = document.createElement('span');
  left.textContent = result.flagged
    ? `SHIELDED · ${result.categoryLabel} (${scorePct}%)`
    : `SAFE · Kept visible (${scorePct}% negativity)`;

  const right = document.createElement('span');
  right.className = 'small';
  right.textContent = `${result.model.split('/').pop()} · ${result.modality} · ${result.latencyMs}ms`;

  banner.append(left, right);

  const noulPct = Math.round(result.trace.noulProbability * 100);
  const intensityPct = Math.round(result.trace.intensityScore * 100);

  el<HTMLElement>('trace-noul-val').textContent = `${noulPct}%`;
  el<HTMLDivElement>('trace-noul-bar').style.width = `${noulPct}%`;
  el<HTMLElement>('trace-score-val').textContent = `${intensityPct}%`;
  el<HTMLElement>('trace-score-level').textContent = result.trace.intensityLevel;
  el<HTMLDivElement>('trace-score-bar').style.width = `${intensityPct}%`;

  const bars = el<HTMLDivElement>('trace-choice-bars');
  bars.replaceChildren();

  const sorted = Object.entries(result.trace.probabilities).sort((a, b) => b[1] - a[1]);
  for (const [id, prob] of sorted) {
    const pct = Math.round(prob * 100);
    const cat = settings.categories.find((c) => c.id === id);
    const row = document.createElement('div');
    row.className = 'choice-row';

    const name = document.createElement('span');
    name.textContent = id === 'safe' ? 'Safe (keep visible)' : cat?.label ?? id;

    const meter = document.createElement('div');
    meter.className = 'meter';
    const fill = document.createElement('div');
    fill.className = 'meter-fill';
    fill.style.width = `${pct}%`;
    if (id === 'safe') fill.style.background = 'var(--ok)';
    meter.appendChild(fill);

    const pctSpan = document.createElement('span');
    pctSpan.className = 'choice-pct';
    pctSpan.textContent = `${pct}%`;

    row.append(name, meter, pctSpan);
    bars.appendChild(row);
  }
}

let latestDebugLogs: DebugLogEntry[] = [];

function renderDebugLogs(logs: DebugLogEntry[]): void {
  latestDebugLogs = logs;
  const list = el<HTMLDivElement>('debug-log-list');
  list.replaceChildren();
  if (logs.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'muted small';
    empty.textContent = 'No debug events recorded yet. Browse a page or run the Sandbox.';
    list.appendChild(empty);
    return;
  }

  for (const entry of [...logs].reverse()) {
    const row = document.createElement('div');
    row.className = `debug-row level-${entry.level}`;

    const ts = document.createElement('span');
    ts.className = 'debug-ts';
    ts.textContent = new Date(entry.ts).toLocaleTimeString([], {
      hour12: false,
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });

    const src = document.createElement('span');
    src.className = 'debug-src';
    src.textContent = `[${entry.source}]`;

    const msg = document.createElement('span');
    msg.className = 'debug-msg';
    const extra = entry.data ? ` ${JSON.stringify(entry.data)}` : '';
    msg.textContent = `${entry.message}${extra}`;

    row.append(ts, src, msg);
    list.appendChild(row);
  }
}

async function refreshDebugLogs(): Promise<void> {
  if (!settings?.debugMode) return;
  const resp = await send<{ ok: boolean; logs?: DebugLogEntry[] }>({ type: 'GET_DEBUG_LOGS' });
  if (resp?.ok && resp.logs) {
    renderDebugLogs(resp.logs);
  }
}

async function pollStatus(): Promise<void> {
  const resp = await send<{ ok: boolean; status?: ModelStatus; cacheSize?: number }>({
    type: 'GET_MODEL_STATUS',
  });
  if (resp?.ok && resp.status) {
    renderStatus(resp.status, resp.cacheSize ?? 0);
  }
  if (settings?.debugMode) {
    await refreshDebugLogs();
  }
}

function wireNavigation(): void {
  document.querySelectorAll<HTMLButtonElement>('.nav-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const tab = btn.dataset.tab;
      document.querySelectorAll('.nav-btn').forEach((b) => b.classList.toggle('active', b === btn));
      document.querySelectorAll<HTMLElement>('.panel').forEach((p) => {
        p.classList.toggle('active', p.dataset.panel === tab);
      });
    });
  });
}

function wireHandlers(): void {
  document.querySelectorAll<HTMLLabelElement>('.provider-card').forEach((card) => {
    card.addEventListener('click', () => {
      const provider = card.dataset.provider as ProviderKind;
      if (settings.provider === provider) return;
      settings.provider = provider;
      renderProviderSectionVisibility();
      void persist('Decision provider updated');
    });
  });

  // Local browser config
  el<HTMLSelectElement>('local-model-preset').addEventListener('change', (e) => {
    settings.localBrowser.modelPreset = (e.target as HTMLSelectElement).value as LocalTextModelPreset;
    renderLocalModelDetails();
    void persist();
  });
  el<HTMLInputElement>('local-custom-model-id').addEventListener('change', (e) => {
    settings.localBrowser.customModelId = (e.target as HTMLInputElement).value.trim();
    void persist();
  });
  el<HTMLSelectElement>('local-device').addEventListener('change', (e) => {
    settings.localBrowser.device = (e.target as HTMLSelectElement).value as LocalComputeDevice;
    void persist();
  });
  el<HTMLSelectElement>('local-dtype').addEventListener('change', (e) => {
    settings.localBrowser.dtype = (e.target as HTMLSelectElement).value as LocalDtype;
    void persist();
  });
  el<HTMLInputElement>('local-enable-vision').addEventListener('change', (e) => {
    settings.localBrowser.enableVision = (e.target as HTMLInputElement).checked;
    renderLocalModelDetails();
    void persist();
  });
  el<HTMLSelectElement>('local-vision-preset').addEventListener('change', (e) => {
    settings.localBrowser.visionModelPreset = (e.target as HTMLSelectElement)
      .value as LocalVisionModelPreset;
    renderLocalModelDetails();
    void persist();
  });
  el<HTMLInputElement>('local-custom-vision-id').addEventListener('change', (e) => {
    settings.localBrowser.customVisionModelId = (e.target as HTMLInputElement).value.trim();
    void persist();
  });

  el<HTMLButtonElement>('preload-model-btn').addEventListener('click', async () => {
    const btn = el<HTMLButtonElement>('preload-model-btn');
    btn.disabled = true;
    btn.textContent = 'Loading…';
    const resp = await send<{ ok: boolean; error?: string }>({ type: 'PRELOAD_LOCAL_MODEL' });
    btn.disabled = false;
    btn.textContent = 'Preload / Verify Model';
    showToast(resp.ok ? 'Local model ready!' : `Load error: ${resp.error ?? 'Unknown'}`);
    await pollStatus();
  });

  // Gemini Decisions API config
  el<HTMLSelectElement>('gemini-model').addEventListener('change', (e) => {
    settings.geminiDecisions.model = (e.target as HTMLSelectElement).value;
    const gMeta = GEMINI_DECISION_MODELS.find((m) => m.id === settings.geminiDecisions.model);
    el<HTMLElement>('gemini-model-notes').textContent =
      gMeta?.notes ?? 'Custom Gemini Decisions model identifier.';
    void persist();
  });
  el<HTMLInputElement>('gemini-apikey').addEventListener('change', (e) => {
    settings.geminiDecisions.apiKey = (e.target as HTMLInputElement).value.trim();
    void persist();
  });
  el<HTMLInputElement>('gemini-endpoint').addEventListener('change', (e) => {
    settings.geminiDecisions.endpointUrl = (e.target as HTMLInputElement).value.trim();
    void persist();
  });
  el<HTMLInputElement>('gemini-timeout').addEventListener('change', (e) => {
    settings.geminiDecisions.timeoutMs = Number((e.target as HTMLInputElement).value) || 12000;
    void persist();
  });
  el<HTMLInputElement>('gemini-multimodal').addEventListener('change', (e) => {
    settings.geminiDecisions.enableMultimodalImages = (e.target as HTMLInputElement).checked;
    el<HTMLDivElement>('gemini-resolution-wrap').hidden = !settings.geminiDecisions.enableMultimodalImages;
    void persist();
  });
  el<HTMLSelectElement>('gemini-resolution').addEventListener('change', (e) => {
    settings.geminiDecisions.imageResolution = (e.target as HTMLSelectElement).value as GeminiImageResolution;
    void persist();
  });

  // System One API config
  el<HTMLSelectElement>('sys1-preset').addEventListener('change', (e) => {
    const preset = (e.target as HTMLSelectElement).value as SystemOnePreset;
    const meta = SYSTEM_ONE_PRESETS[preset];
    settings.systemOneApi.preset = preset;
    settings.systemOneApi.endpointUrl = meta.endpointUrl;
    settings.systemOneApi.model = meta.defaultModel;
    settings.systemOneApi.enableMultimodalImages = meta.supportsImages && settings.systemOneApi.enableMultimodalImages;
    renderAllFields();
    void persist();
  });
  el<HTMLInputElement>('sys1-model').addEventListener('change', (e) => {
    settings.systemOneApi.model = (e.target as HTMLInputElement).value.trim();
    void persist();
  });
  el<HTMLInputElement>('sys1-endpoint').addEventListener('change', (e) => {
    settings.systemOneApi.endpointUrl = (e.target as HTMLInputElement).value.trim();
    void persist();
  });
  el<HTMLInputElement>('sys1-apikey').addEventListener('change', (e) => {
    settings.systemOneApi.apiKey = (e.target as HTMLInputElement).value.trim();
    void persist();
  });
  el<HTMLInputElement>('sys1-timeout').addEventListener('change', (e) => {
    settings.systemOneApi.timeoutMs = Number((e.target as HTMLInputElement).value) || 12000;
    void persist();
  });
  el<HTMLInputElement>('sys1-multimodal').addEventListener('change', (e) => {
    settings.systemOneApi.enableMultimodalImages = (e.target as HTMLInputElement).checked;
    void persist();
  });

  // OpenAI-Compatible config
  el<HTMLInputElement>('oai-endpoint').addEventListener('change', (e) => {
    settings.openaiCompatible.endpointUrl = (e.target as HTMLInputElement).value.trim();
    void persist();
  });
  el<HTMLInputElement>('oai-model').addEventListener('change', (e) => {
    settings.openaiCompatible.model = (e.target as HTMLInputElement).value.trim();
    void persist();
  });
  el<HTMLInputElement>('oai-apikey').addEventListener('change', (e) => {
    settings.openaiCompatible.apiKey = (e.target as HTMLInputElement).value.trim();
    void persist();
  });
  el<HTMLInputElement>('oai-timeout').addEventListener('change', (e) => {
    settings.openaiCompatible.timeoutMs = Number((e.target as HTMLInputElement).value) || 15000;
    void persist();
  });

  // Calibration & cache
  const threshSlider = el<HTMLInputElement>('global-threshold');
  threshSlider.addEventListener('input', () => {
    el<HTMLElement>('global-threshold-label').textContent = `${threshSlider.value}%`;
  });
  threshSlider.addEventListener('change', () => {
    settings.threshold = Number(threshSlider.value) / 100;
    renderCategories();
    void persist();
  });
  el<HTMLInputElement>('cache-enabled').addEventListener('change', (e) => {
    settings.cacheEnabled = (e.target as HTMLInputElement).checked;
    void persist();
  });
  el<HTMLInputElement>('batching-enabled').addEventListener('change', (e) => {
    settings.batchingEnabled = (e.target as HTMLInputElement).checked;
    el<HTMLElement>('batch-size-wrap').hidden = !settings.batchingEnabled;
    void persist(settings.batchingEnabled ? 'Multi-item batching enabled' : 'Multi-item batching disabled');
  });
  el<HTMLSelectElement>('batch-size').addEventListener('change', (e) => {
    settings.batchSize = Number((e.target as HTMLSelectElement).value) || 8;
    void persist();
  });
  el<HTMLButtonElement>('clear-cache-btn').addEventListener('click', async () => {
    await send({ type: 'CLEAR_CACHE' });
    showToast('Cache cleared');
    await pollStatus();
  });
  el<HTMLInputElement>('custom-context').addEventListener('change', (e) => {
    settings.customContext = (e.target as HTMLInputElement).value.trim();
    void persist();
  });
  el<HTMLInputElement>('debug-mode').addEventListener('change', (e) => {
    settings.debugMode = (e.target as HTMLInputElement).checked;
    el<HTMLDivElement>('debug-log-card').hidden = !settings.debugMode;
    void persist(settings.debugMode ? 'Debug mode enabled' : 'Debug mode disabled');
    if (settings.debugMode) void refreshDebugLogs();
  });
  el<HTMLButtonElement>('refresh-logs-btn').addEventListener('click', () => {
    void refreshDebugLogs();
  });
  el<HTMLButtonElement>('copy-logs-btn').addEventListener('click', async () => {
    const text = latestDebugLogs
      .map((l) => `${new Date(l.ts).toISOString()} [${l.source}/${l.level}] ${l.message}${l.data ? ' ' + JSON.stringify(l.data) : ''}`)
      .join('\n');
    await navigator.clipboard.writeText(text || '(no logs)');
    showToast('Debug logs copied');
  });
  el<HTMLButtonElement>('clear-logs-btn').addEventListener('click', async () => {
    await send({ type: 'CLEAR_DEBUG_LOGS' });
    renderDebugLogs([]);
    showToast('Debug logs cleared');
  });

  // Add custom category
  el<HTMLButtonElement>('add-category-btn').addEventListener('click', () => {
    const labelInput = el<HTMLInputElement>('new-cat-label');
    const descInput = el<HTMLInputElement>('new-cat-desc');
    const threshInput = el<HTMLInputElement>('new-cat-threshold');

    const label = labelInput.value.trim();
    const desc = descInput.value.trim();
    if (!label) {
      showToast('Please enter a category name');
      return;
    }

    const baseId = label.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || 'custom';
    let id = baseId;
    let suffix = 2;
    while (id === 'safe' || settings.categories.some((c) => c.id === id)) {
      id = `${baseId}_${suffix}`;
      suffix += 1;
    }

    const threshNum = Number(threshInput.value);
    settings.categories.push({
      id,
      label,
      description: desc || label,
      enabled: true,
      threshold:
        threshInput.value.trim() && Number.isFinite(threshNum)
          ? Math.max(0.15, Math.min(0.95, threshNum / 100))
          : undefined,
      builtIn: false,
    });

    labelInput.value = '';
    descInput.value = '';
    threshInput.value = '';
    renderCategories();
    void persist('Custom category added');
  });

  // Actions & Content types
  el<HTMLSelectElement>('action-mode').addEventListener('change', (e) => {
    settings.action = (e.target as HTMLSelectElement).value as FlagAction;
    void persist();
  });
  const blurSlider = el<HTMLInputElement>('blur-strength');
  blurSlider.addEventListener('input', () => {
    el<HTMLElement>('blur-strength-label').textContent = `${blurSlider.value}px`;
    el<HTMLDivElement>('blur-preview-content').style.filter = `blur(${blurSlider.value}px)`;
  });
  blurSlider.addEventListener('change', () => {
    settings.blurStrengthPx = Number(blurSlider.value);
    void persist();
  });
  el<HTMLSelectElement>('replace-style').addEventListener('change', (e) => {
    settings.replaceStyle = (e.target as HTMLSelectElement).value as ReplaceStyle;
    void persist();
  });
  el<HTMLInputElement>('custom-replace-text').addEventListener('change', (e) => {
    settings.customReplaceText = (e.target as HTMLInputElement).value.trim();
    void persist();
  });
  el<HTMLInputElement>('reveal-on-hover').addEventListener('change', (e) => {
    settings.revealOnHover = (e.target as HTMLInputElement).checked;
    void persist();
  });
  el<HTMLInputElement>('show-category-badge').addEventListener('change', (e) => {
    settings.showCategoryBadge = (e.target as HTMLInputElement).checked;
    void persist();
  });
  el<HTMLInputElement>('show-confidence').addEventListener('change', (e) => {
    settings.showConfidence = (e.target as HTMLInputElement).checked;
    void persist();
  });
  el<HTMLInputElement>('scan-text').addEventListener('change', (e) => {
    settings.scanTypes.text = (e.target as HTMLInputElement).checked;
    void persist();
  });
  el<HTMLInputElement>('scan-links').addEventListener('change', (e) => {
    settings.scanTypes.links = (e.target as HTMLInputElement).checked;
    void persist();
  });
  el<HTMLInputElement>('scan-images').addEventListener('change', (e) => {
    settings.scanTypes.images = (e.target as HTMLInputElement).checked;
    void persist();
  });
  el<HTMLInputElement>('scan-videos').addEventListener('change', (e) => {
    settings.scanTypes.videos = (e.target as HTMLInputElement).checked;
    void persist();
  });
  el<HTMLInputElement>('min-text-length').addEventListener('change', (e) => {
    settings.minTextLength = Number((e.target as HTMLInputElement).value) || 28;
    void persist();
  });
  el<HTMLInputElement>('max-text-length').addEventListener('change', (e) => {
    settings.maxTextLength = Number((e.target as HTMLInputElement).value) || 900;
    void persist();
  });

  // Sites & backup
  el<HTMLSelectElement>('site-rule-mode').addEventListener('change', (e) => {
    settings.siteRuleMode = (e.target as HTMLSelectElement).value as SiteRuleMode;
    void persist();
  });
  el<HTMLTextAreaElement>('allowlist-text').addEventListener('change', (e) => {
    settings.allowlist = sanitizeDomainList((e.target as HTMLTextAreaElement).value.split('\n'));
    void persist('Allowlist updated');
  });
  el<HTMLTextAreaElement>('blocklist-text').addEventListener('change', (e) => {
    settings.blocklist = sanitizeDomainList((e.target as HTMLTextAreaElement).value.split('\n'));
    void persist('Blocklist updated');
  });

  el<HTMLButtonElement>('export-btn').addEventListener('click', () => {
    const safeCopy = structuredClone(settings);
    // Strip secrets by default for safe sharing
    safeCopy.geminiDecisions.apiKey = '';
    safeCopy.systemOneApi.apiKey = '';
    safeCopy.openaiCompatible.apiKey = '';
    const blob = new Blob([JSON.stringify(safeCopy, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'calmweb-settings.json';
    a.click();
    URL.revokeObjectURL(url);
    showToast('Exported settings (API keys omitted)');
  });

  const importInput = el<HTMLInputElement>('import-file');
  el<HTMLButtonElement>('import-btn').addEventListener('click', () => importInput.click());
  importInput.addEventListener('change', async () => {
    const file = importInput.files?.[0];
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text());
      settings = mergeWithDefaults(parsed);
      renderAllFields();
      await persist('Settings imported');
    } catch {
      showToast('Invalid JSON settings file');
    } finally {
      importInput.value = '';
    }
  });

  el<HTMLButtonElement>('reset-btn').addEventListener('click', async () => {
    if (!confirm('Reset all CalmWeb settings to defaults?')) return;
    const resp = await send<{ ok: boolean; settings?: CalmWebSettings }>({ type: 'RESET_SETTINGS' });
    if (resp.ok && resp.settings) {
      settings = resp.settings;
      renderAllFields();
      showToast('Reset to defaults');
    }
  });

  // Live Decision Sandbox
  el<HTMLInputElement>('sandbox-image').addEventListener('change', async (e) => {
    const file = (e.target as HTMLInputElement).files?.[0];
    if (!file) {
      sandboxImageDataUrl = undefined;
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      sandboxImageDataUrl = typeof reader.result === 'string' ? reader.result : undefined;
    };
    reader.readAsDataURL(file);
  });

  el<HTMLButtonElement>('sandbox-run-btn').addEventListener('click', async () => {
    const btn = el<HTMLButtonElement>('sandbox-run-btn');
    const text = el<HTMLTextAreaElement>('sandbox-input').value.trim();
    if (!text && !sandboxImageDataUrl) {
      showToast('Enter text or select an image first');
      return;
    }
    btn.disabled = true;
    btn.textContent = 'Running decision model…';
    try {
      const resp = await send<{ ok: boolean; result?: DecisionResult; error?: string }>({
        type: 'TEST_PROVIDER',
        text,
        imageDataUrl: sandboxImageDataUrl,
        settingsOverride: settings,
      });
      if (resp.ok && resp.result) {
        renderSandboxResult(resp.result);
      } else {
        showToast(`Error: ${resp.error ?? 'Decision failed'}`);
      }
    } finally {
      btn.disabled = false;
      btn.textContent = 'Run Decision Model';
      await pollStatus();
    }
  });
}

async function init(): Promise<void> {
  populateStaticSelects();
  wireNavigation();

  const resp = await send<{ ok: boolean; settings?: CalmWebSettings }>({ type: 'GET_SETTINGS' });
  settings = resp?.ok && resp.settings ? resp.settings : mergeWithDefaults({});
  renderAllFields();
  wireHandlers();

  await pollStatus();
  window.setInterval(() => void pollStatus(), 1200);

  // Stay in sync if settings are modified from the popup or another tab
  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName !== 'local' || !changes[SETTINGS_STORAGE_KEY]?.newValue) return;
    settings = mergeWithDefaults(changes[SETTINGS_STORAGE_KEY].newValue);
    renderAllFields();
  });
}

void init();
