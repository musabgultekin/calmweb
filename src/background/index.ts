import { DecisionEngine } from '../decision/engine';
import { reapplyThreshold } from '../decision/prompts';
import { DecisionCache, buildUnitCacheKey, computeDecisionConfigSignature } from '../shared/cache';
import { loadSettings, resetSettings, saveSettings } from '../shared/storage';
import type {
  CalmWebSettings,
  ContentUnit,
  DebugLogEntry,
  DebugLogLevel,
  DecisionResult,
  ExtensionMessage,
  ModelStatus,
  PageStats,
} from '../shared/types';

const OFFSCREEN_URL = 'offscreen.html';
const MAX_IMAGE_BYTES = 1_500_000;
const MAX_DEBUG_LOGS = 200;

const cache = new DecisionCache(1200, 30 * 60 * 1000);
const inFlight = new Map<string, Promise<DecisionResult>>();
const tabStats = new Map<number, PageStats>();
const debugLogs: DebugLogEntry[] = [];

function pushDebugLog(
  source: DebugLogEntry['source'],
  level: DebugLogLevel,
  message: string,
  data?: Record<string, unknown>,
  emitConsole = false,
): void {
  const entry: DebugLogEntry = { ts: Date.now(), source, level, message, data };
  debugLogs.push(entry);
  if (debugLogs.length > MAX_DEBUG_LOGS) {
    debugLogs.splice(0, debugLogs.length - MAX_DEBUG_LOGS);
  }
  if (emitConsole) {
    const fn = level === 'error' ? console.error : level === 'warn' ? console.warn : console.info;
    if (data) fn(`[CalmWeb:${source}] ${message}`, data);
    else fn(`[CalmWeb:${source}] ${message}`);
  }
}

let creatingOffscreen: Promise<void> | null = null;
let latestModelStatus: ModelStatus = {
  state: 'idle',
  provider: 'local-browser',
  model: 'kev-0.6b',
  progress: 0,
  updatedAt: Date.now(),
};

async function ensureOffscreenDocument(): Promise<void> {
  const existing = await chrome.runtime.getContexts({
    contextTypes: [chrome.runtime.ContextType.OFFSCREEN_DOCUMENT],
    documentUrls: [chrome.runtime.getURL(OFFSCREEN_URL)],
  });
  if (existing.length > 0) return;

  if (creatingOffscreen) {
    return creatingOffscreen;
  }

  creatingOffscreen = chrome.offscreen
    .createDocument({
      url: OFFSCREEN_URL,
      reasons: [chrome.offscreen.Reason.WORKERS],
      justification: 'Run local ONNX/WebGPU System One decision model inference for CalmWeb.',
    })
    .finally(() => {
      creatingOffscreen = null;
    });

  return creatingOffscreen;
}

async function classifyViaOffscreen(
  unit: ContentUnit,
  settings: CalmWebSettings,
): Promise<DecisionResult> {
  await ensureOffscreenDocument();
  const response = (await chrome.runtime.sendMessage({
    type: 'OFFSCREEN_CLASSIFY',
    target: 'offscreen',
    unit,
    settings,
  } satisfies ExtensionMessage)) as { ok: boolean; result?: DecisionResult; error?: string };

  if (!response?.ok || !response.result) {
    throw new Error(response?.error || 'Local decision model failed to return a result.');
  }
  return response.result;
}

const engine = new DecisionEngine(classifyViaOffscreen);

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  const chunk = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function getConfiguredModelName(settings: CalmWebSettings): string {
  switch (settings.provider) {
    case 'local-browser':
      return settings.localBrowser.modelPreset === 'custom'
        ? settings.localBrowser.customModelId || 'kev-0.6b'
        : settings.localBrowser.modelPreset;
    case 'gemini-decisions':
      return settings.geminiDecisions.model || 'gemini-decision-2';
    case 'system-one-api':
      return settings.systemOneApi.model || 'jev-latest';
    case 'openai-compatible':
      return settings.openaiCompatible.model || 'qwen2.5:3b';
  }
}

/**
 * Fetches a cross-origin image in extension context (bypassing page CORS taint)
 * when external multimodal image evaluation is enabled (Gemini Decisions or TypeSafe Jev).
 */
async function enrichImageDataUrlIfNeeded(
  unit: ContentUnit,
  settings: CalmWebSettings,
): Promise<ContentUnit> {
  const wantsExternalImage =
    (settings.provider === 'gemini-decisions' && settings.geminiDecisions.enableMultimodalImages) ||
    (settings.provider === 'system-one-api' && settings.systemOneApi.enableMultimodalImages);

  if (
    !wantsExternalImage ||
    unit.imageDataUrl ||
    !unit.imageUrl ||
    !/^https?:\/\//i.test(unit.imageUrl)
  ) {
    return unit;
  }

  try {
    const resp = await fetch(unit.imageUrl, { signal: AbortSignal.timeout(5000) });
    if (!resp.ok) return unit;
    const contentType = resp.headers.get('content-type') || 'image/jpeg';
    if (!contentType.startsWith('image/')) return unit;
    const buf = await resp.arrayBuffer();
    if (buf.byteLength === 0 || buf.byteLength > MAX_IMAGE_BYTES) return unit;
    const base64 = arrayBufferToBase64(buf);
    const mime = contentType.split(';')[0].trim();
    if (settings.debugMode) {
      pushDebugLog(
        'background',
        'info',
        `Fetched cross-origin image (${Math.round(buf.byteLength / 1024)} KB ${mime})`,
        { unitId: unit.id, domain: unit.pageDomain },
        true,
      );
    }
    return { ...unit, imageDataUrl: `data:${mime};base64,${base64}` };
  } catch (err) {
    if (settings.debugMode) {
      pushDebugLog(
        'background',
        'warn',
        `Image fetch skipped: ${err instanceof Error ? err.message : String(err)}`,
        { unitId: unit.id },
        true,
      );
    }
    return unit;
  }
}

async function classifyWithCache(
  unit: ContentUnit,
  settings: CalmWebSettings,
  bypassCache = false,
): Promise<DecisionResult> {
  const sig = computeDecisionConfigSignature(settings);
  const key = buildUnitCacheKey(unit, sig);
  const snippet = unit.text.trim().replace(/\s+/g, ' ').slice(0, 72);

  if (settings.cacheEnabled && !bypassCache) {
    const hit = cache.get(key);
    if (hit) {
      const updated = reapplyThreshold(hit, settings);
      if (settings.debugMode) {
        pushDebugLog(
          'background',
          'info',
          `Cache HIT (${updated.flagged ? 'FLAGGED' : 'SAFE'} ${Math.round(updated.score * 100)}%)`,
          { kind: unit.kind, domain: unit.pageDomain, category: updated.categoryId, snippet },
          true,
        );
      }
      return updated;
    }

    const pending = inFlight.get(key);
    if (pending) {
      if (settings.debugMode) {
        pushDebugLog('background', 'info', 'Deduplicated in-flight request', { snippet }, true);
      }
      return pending.then((res) => reapplyThreshold(res, settings));
    }
  }

  const run = (async () => {
    const prepared = await enrichImageDataUrlIfNeeded(unit, settings);
    const result = await engine.classify(prepared, settings);
    if (settings.cacheEnabled) {
      cache.set(key, result);
    }
    if (settings.debugMode) {
      pushDebugLog(
        'background',
        'info',
        `${result.flagged ? 'FLAGGED' : 'SAFE'} (${Math.round(result.score * 100)}% · ${result.categoryLabel}) via ${result.provider}/${result.model} in ${result.latencyMs}ms`,
        {
          kind: unit.kind,
          modality: result.modality,
          domain: unit.pageDomain,
          noul: Number(result.trace.noulProbability.toFixed(3)),
          intensity: Number(result.trace.intensityScore.toFixed(3)),
          safe: Number(result.trace.safeProbability.toFixed(3)),
          choice: result.trace.primaryChoice,
          snippet,
        },
        true,
      );
    }
    if (settings.provider !== 'local-browser') {
      latestModelStatus = {
        state: 'ready',
        provider: settings.provider,
        model: result.model,
        progress: 100,
        updatedAt: Date.now(),
      };
    }
    return result;
  })();

  if (settings.cacheEnabled && !bypassCache) {
    inFlight.set(key, run);
  }

  try {
    return await run;
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : String(err);
    if (settings.debugMode) {
      pushDebugLog(
        'background',
        'error',
        `Classification error (${settings.provider}/${getConfiguredModelName(settings)}): ${errMsg}`,
        { kind: unit.kind, domain: unit.pageDomain, snippet },
        true,
      );
    }
    if (settings.provider !== 'local-browser') {
      latestModelStatus = {
        state: 'error',
        provider: settings.provider,
        model: getConfiguredModelName(settings),
        progress: 0,
        error: errMsg,
        updatedAt: Date.now(),
      };
    }
    throw err;
  } finally {
    inFlight.delete(key);
  }
}

async function classifyBatchWithCache(
  units: ContentUnit[],
  settings: CalmWebSettings,
): Promise<{ results: Record<string, DecisionResult>; errors: Record<string, string> }> {
  const results: Record<string, DecisionResult> = {};
  const errors: Record<string, string> = {};
  if (units.length === 0) return { results, errors };

  const sig = computeDecisionConfigSignature(settings);
  const inFlightAwaits: Array<Promise<void>> = [];
  // Group identical uncached units by cache key so duplicates in one batch are sent once
  const uncachedByKey = new Map<string, { primary: ContentUnit; unitIds: string[] }>();

  for (const unit of units) {
    const key = buildUnitCacheKey(unit, sig);
    if (settings.cacheEnabled) {
      const hit = cache.get(key);
      if (hit) {
        const updated = reapplyThreshold(hit, settings);
        results[unit.id] = updated;
        if (settings.debugMode) {
          pushDebugLog(
            'background',
            'info',
            `Cache HIT (${updated.flagged ? 'FLAGGED' : 'SAFE'} ${Math.round(updated.score * 100)}%)`,
            {
              kind: unit.kind,
              domain: unit.pageDomain,
              category: updated.categoryId,
              snippet: unit.text.trim().replace(/\s+/g, ' ').slice(0, 72),
            },
            true,
          );
        }
        continue;
      }

      const pending = inFlight.get(key);
      if (pending) {
        inFlightAwaits.push(
          pending
            .then((res) => {
              results[unit.id] = reapplyThreshold(res, settings);
            })
            .catch((err) => {
              errors[unit.id] = err instanceof Error ? err.message : String(err);
            }),
        );
        continue;
      }
    }

    const existing = uncachedByKey.get(key);
    if (existing) {
      existing.unitIds.push(unit.id);
    } else {
      uncachedByKey.set(key, { primary: unit, unitIds: [unit.id] });
    }
  }

  const uncachedGroups = Array.from(uncachedByKey.entries());

  // Use native multi-item single-request batching when enabled & supported
  if (settings.batchingEnabled && uncachedGroups.length > 1 && engine.supportsNativeBatch(settings)) {
    const chunkSize = Math.max(2, Math.min(16, settings.batchSize || 8));

    for (let offset = 0; offset < uncachedGroups.length; offset += chunkSize) {
      const chunk = uncachedGroups.slice(offset, offset + chunkSize);

      // Register inFlight promises per cache key so concurrent tabs deduplicate cleanly
      const resolvers = new Map<
        string,
        { resolve: (r: DecisionResult) => void; reject: (e: unknown) => void }
      >();
      if (settings.cacheEnabled) {
        for (const [key] of chunk) {
          const promise = new Promise<DecisionResult>((resolve, reject) => {
            resolvers.set(key, { resolve, reject });
          });
          inFlight.set(key, promise);
        }
      }

      try {
        const preparedUnits = await Promise.all(
          chunk.map(([, group]) => enrichImageDataUrlIfNeeded(group.primary, settings)),
        );
        const batchResults = await engine.classifyBatch(preparedUnits, settings);

        let flaggedInChunk = 0;
        let sharedLatency = 0;
        let modelName = getConfiguredModelName(settings);

        chunk.forEach(([key, group], idx) => {
          const decision = batchResults[idx];
          if (!decision) {
            const missErr = new Error('Missing item decision in batch response.');
            resolvers.get(key)?.reject(missErr);
            for (const uid of group.unitIds) errors[uid] = missErr.message;
            return;
          }

          if (settings.cacheEnabled) {
            cache.set(key, decision);
          }
          resolvers.get(key)?.resolve(decision);
          for (const uid of group.unitIds) {
            results[uid] = decision;
          }
          if (decision.flagged) flaggedInChunk += 1;
          sharedLatency = decision.latencyMs;
          modelName = decision.model;
        });

        latestModelStatus = {
          state: 'ready',
          provider: settings.provider,
          model: modelName,
          progress: 100,
          updatedAt: Date.now(),
        };

        if (settings.debugMode) {
          pushDebugLog(
            'background',
            'info',
            `Batch classified ${chunk.length} items in 1 API call (${sharedLatency}ms · ~${Math.round(sharedLatency / chunk.length)}ms/item · ${flaggedInChunk} flagged)`,
            {
              provider: settings.provider,
              model: modelName,
              domain: chunk[0][1].primary.pageDomain,
              items: chunk.map(([, g], idx) => ({
                kind: g.primary.kind,
                flagged: batchResults[idx]?.flagged ?? false,
                score: Math.round((batchResults[idx]?.score ?? 0) * 100),
                category: batchResults[idx]?.categoryId ?? 'safe',
                snippet: g.primary.text.trim().replace(/\s+/g, ' ').slice(0, 56),
              })),
            },
            true,
          );
        }
      } catch (err) {
        const errMsg = err instanceof Error ? err.message : String(err);
        for (const [key, group] of chunk) {
          resolvers.get(key)?.reject(err);
          for (const uid of group.unitIds) errors[uid] = errMsg;
        }
        if (settings.debugMode) {
          pushDebugLog(
            'background',
            'error',
            `Batch classification error (${settings.provider}/${getConfiguredModelName(settings)}, ${chunk.length} items): ${errMsg}`,
            undefined,
            true,
          );
        }
        latestModelStatus = {
          state: 'error',
          provider: settings.provider,
          model: getConfiguredModelName(settings),
          progress: 0,
          error: errMsg,
          updatedAt: Date.now(),
        };
      } finally {
        for (const [key] of chunk) {
          inFlight.delete(key);
        }
      }
    }
  } else if (uncachedGroups.length > 0) {
    // Per-item path (batching disabled, single uncached item, local browser, or OpenAI-compatible)
    const concurrency = settings.provider === 'local-browser' ? 1 : 3;
    let idx = 0;

    const worker = async () => {
      while (idx < uncachedGroups.length) {
        const [, group] = uncachedGroups[idx];
        idx += 1;
        try {
          const decision = await classifyWithCache(group.primary, settings);
          for (const uid of group.unitIds) results[uid] = decision;
        } catch (err) {
          const errMsg = err instanceof Error ? err.message : String(err);
          for (const uid of group.unitIds) errors[uid] = errMsg;
        }
      }
    };

    await Promise.all(
      Array.from({ length: Math.min(concurrency, uncachedGroups.length) }, worker),
    );
  }

  await Promise.all(inFlightAwaits);
  return { results, errors };
}

async function updateBadgeForTab(tabId: number): Promise<void> {
  const stats = tabStats.get(tabId);
  if (!stats) {
    await chrome.action.setBadgeText({ tabId, text: '' }).catch(() => {});
    return;
  }
  const text = stats.flagged > 0 ? (stats.flagged > 99 ? '99+' : String(stats.flagged)) : '';
  await chrome.action.setBadgeBackgroundColor({ tabId, color: '#2b6cb0' }).catch(() => {});
  await chrome.action.setBadgeText({ tabId, text }).catch(() => {});
}

async function broadcastSettingsUpdated(settings: CalmWebSettings): Promise<void> {
  const tabs = await chrome.tabs.query({});
  await Promise.all(
    tabs.map((tab) => {
      if (tab.id === undefined) return Promise.resolve();
      return chrome.tabs
        .sendMessage(tab.id, { type: 'SETTINGS_UPDATED', settings } satisfies ExtensionMessage)
        .catch(() => {});
    }),
  );
}

async function getActiveTabId(): Promise<number | undefined> {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab?.id;
}

chrome.runtime.onMessage.addListener((message: ExtensionMessage, sender, sendResponse) => {
  if (!message || ('target' in message && message.target === 'offscreen')) {
    return false;
  }

  switch (message.type) {
    case 'OFFSCREEN_STATUS_UPDATE': {
      latestModelStatus = message.status;
      sendResponse({ ok: true });
      return false;
    }

    case 'GET_SETTINGS': {
      loadSettings()
        .then((settings) => sendResponse({ ok: true, settings }))
        .catch((err: unknown) =>
          sendResponse({ ok: false, error: err instanceof Error ? err.message : String(err) }),
        );
      return true;
    }

    case 'SAVE_SETTINGS': {
      saveSettings(message.settings)
        .then(async (settings) => {
          if (settings.provider !== 'local-browser') {
            // Release local GPU/WASM memory when user switches to external API
            chrome.runtime
              .sendMessage({ type: 'OFFSCREEN_DISPOSE', target: 'offscreen' } satisfies ExtensionMessage)
              .catch(() => {});
            latestModelStatus = {
              state: 'idle',
              provider: settings.provider,
              model: getConfiguredModelName(settings),
              progress: 100,
              updatedAt: Date.now(),
            };
          }
          await broadcastSettingsUpdated(settings);
          sendResponse({ ok: true, settings });
        })
        .catch((err: unknown) =>
          sendResponse({ ok: false, error: err instanceof Error ? err.message : String(err) }),
        );
      return true;
    }

    case 'RESET_SETTINGS': {
      resetSettings()
        .then(async (settings) => {
          cache.clear();
          await broadcastSettingsUpdated(settings);
          sendResponse({ ok: true, settings });
        })
        .catch((err: unknown) =>
          sendResponse({ ok: false, error: err instanceof Error ? err.message : String(err) }),
        );
      return true;
    }

    case 'GET_MODEL_STATUS': {
      loadSettings()
        .then((settings) => {
          if (settings.provider !== latestModelStatus.provider) {
            latestModelStatus = {
              state: 'idle',
              provider: settings.provider,
              model: getConfiguredModelName(settings),
              progress: settings.provider === 'local-browser' ? 0 : 100,
              updatedAt: Date.now(),
            };
          }
          sendResponse({ ok: true, status: latestModelStatus, cacheSize: cache.size });
        })
        .catch((err: unknown) =>
          sendResponse({ ok: false, error: err instanceof Error ? err.message : String(err) }),
        );
      return true;
    }

    case 'PRELOAD_LOCAL_MODEL': {
      loadSettings()
        .then(async (settings) => {
          if (settings.provider !== 'local-browser') {
            sendResponse({ ok: true, status: latestModelStatus });
            return;
          }
          await ensureOffscreenDocument();
          const resp = (await chrome.runtime.sendMessage({
            type: 'OFFSCREEN_PRELOAD',
            target: 'offscreen',
            settings,
          } satisfies ExtensionMessage)) as { ok: boolean; status?: ModelStatus; error?: string };
          if (resp?.status) latestModelStatus = resp.status;
          sendResponse(resp ?? { ok: false, error: 'Offscreen preload failed.' });
        })
        .catch((err: unknown) =>
          sendResponse({ ok: false, error: err instanceof Error ? err.message : String(err) }),
        );
      return true;
    }

    case 'CLEAR_CACHE': {
      cache.clear();
      sendResponse({ ok: true, cacheSize: 0 });
      return false;
    }

    case 'GET_DEBUG_LOGS': {
      sendResponse({ ok: true, logs: [...debugLogs] });
      return false;
    }

    case 'CLEAR_DEBUG_LOGS': {
      debugLogs.length = 0;
      sendResponse({ ok: true });
      return false;
    }

    case 'APPEND_DEBUG_LOG': {
      pushDebugLog(message.entry.source, message.entry.level, message.entry.message, message.entry.data, false);
      sendResponse({ ok: true });
      return false;
    }

    case 'CLASSIFY_UNIT': {
      loadSettings()
        .then((settings) => classifyWithCache(message.unit, settings, Boolean(message.bypassCache)))
        .then((result) => sendResponse({ ok: true, result }))
        .catch((err: unknown) =>
          sendResponse({ ok: false, error: err instanceof Error ? err.message : String(err) }),
        );
      return true;
    }

    case 'CLASSIFY_BATCH': {
      loadSettings()
        .then((settings) => classifyBatchWithCache(message.units, settings))
        .then((payload) => sendResponse({ ok: true, ...payload }))
        .catch((err: unknown) =>
          sendResponse({ ok: false, error: err instanceof Error ? err.message : String(err) }),
        );
      return true;
    }

    case 'TEST_PROVIDER': {
      (async () => {
        const settings = message.settingsOverride ?? (await loadSettings());
        const unit: ContentUnit = {
          id: 'sandbox-test',
          kind: message.imageDataUrl ? 'image' : 'text',
          text: message.text,
          imageDataUrl: message.imageDataUrl,
          pageDomain: 'sandbox.local',
        };
        const result = await classifyWithCache(unit, settings, true);
        return result;
      })()
        .then((result) => sendResponse({ ok: true, result }))
        .catch((err: unknown) =>
          sendResponse({ ok: false, error: err instanceof Error ? err.message : String(err) }),
        );
      return true;
    }

    case 'REPORT_PAGE_STATS': {
      const tabId = sender.tab?.id;
      if (tabId !== undefined) {
        tabStats.set(tabId, { tabId, ...message.stats });
        void updateBadgeForTab(tabId);
      }
      sendResponse({ ok: true });
      return false;
    }

    case 'GET_PAGE_STATS': {
      (async () => {
        const tabId = message.tabId ?? (await getActiveTabId());
        const stats = tabId !== undefined ? tabStats.get(tabId) ?? null : null;
        sendResponse({ ok: true, stats, tabId });
      })().catch((err: unknown) =>
        sendResponse({ ok: false, error: err instanceof Error ? err.message : String(err) }),
      );
      return true;
    }

    case 'TOGGLE_REVEAL_ALL': {
      (async () => {
        const tabId = message.tabId ?? (await getActiveTabId());
        if (tabId !== undefined) {
          await chrome.tabs.sendMessage(tabId, {
            type: 'TOGGLE_REVEAL_ALL',
            revealed: message.revealed,
          } satisfies ExtensionMessage);
        }
        sendResponse({ ok: true });
      })().catch((err: unknown) =>
        sendResponse({ ok: false, error: err instanceof Error ? err.message : String(err) }),
      );
      return true;
    }

    case 'RESCAN_TAB': {
      (async () => {
        const tabId = message.tabId ?? (await getActiveTabId());
        if (tabId !== undefined) {
          await chrome.tabs.sendMessage(tabId, { type: 'RESCAN_TAB' } satisfies ExtensionMessage);
        }
        sendResponse({ ok: true });
      })().catch((err: unknown) =>
        sendResponse({ ok: false, error: err instanceof Error ? err.message : String(err) }),
      );
      return true;
    }

    default:
      return false;
  }
});

chrome.tabs.onRemoved.addListener((tabId) => {
  tabStats.delete(tabId);
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
  if (changeInfo.status === 'loading') {
    tabStats.delete(tabId);
    void updateBadgeForTab(tabId);
  }
});
