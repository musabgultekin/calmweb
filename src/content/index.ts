import { reapplyThreshold } from '../decision/prompts';
import { DEFAULT_SETTINGS } from '../shared/defaults';
import { shouldScanDomain } from '../shared/storage';
import type {
  CalmWebSettings,
  ContentUnit,
  DecisionResult,
  ExtensionMessage,
} from '../shared/types';
import { TRACKED_ATTR, extractCandidates } from './extractor';
import { CalmOverlayManager } from './overlay';

const DEFAULT_FALLBACK_BATCH_SIZE = 4;
const BATCH_DEBOUNCE_MS = 180;
const MUTATION_DEBOUNCE_MS = 380;

class CalmWebPageController {
  private settings: CalmWebSettings = DEFAULT_SETTINGS;
  private overlays: CalmOverlayManager;
  private readonly elementMap = new Map<string, HTMLElement>();
  private readonly unitMap = new Map<string, ContentUnit>();
  private readonly decisionsMap = new Map<string, DecisionResult>();
  private readonly queuedIds = new Set<string>();
  private readonly pendingBatch: ContentUnit[] = [];

  private intersectionObserver: IntersectionObserver | null = null;
  private mutationObserver: MutationObserver | null = null;
  private batchTimer: number | null = null;
  private mutationTimer: number | null = null;
  private statsTimer: number | null = null;
  private flushing = false;

  private scannedCount = 0;
  private flaggedCount = 0;
  private totalLatencyMs = 0;
  private latencySamples = 0;
  private readonly byCategory: Record<string, number> = {};

  constructor() {
    this.overlays = new CalmOverlayManager(this.settings, () => this.scheduleReportStats());
  }

  private debugLog(
    level: 'info' | 'warn' | 'error',
    message: string,
    consoleData?: Record<string, unknown>,
    forwardData?: Record<string, unknown>,
  ): void {
    if (!this.settings.debugMode) return;
    const fn = level === 'error' ? console.error : level === 'warn' ? console.warn : console.info;
    if (consoleData) fn(`[CalmWeb] ${message}`, consoleData);
    else fn(`[CalmWeb] ${message}`);

    if (forwardData !== undefined || level !== 'info') {
      chrome.runtime
        .sendMessage({
          type: 'APPEND_DEBUG_LOG',
          entry: {
            source: 'content',
            level,
            message: `[${location.hostname}] ${message}`,
            data: forwardData,
          },
        } satisfies ExtensionMessage)
        .catch(() => {});
    }
  }

  async start(): Promise<void> {
    if (window.top !== window) {
      // Avoid running duplicate heavy observers inside tiny tracking iframes
      return;
    }

    const resp = (await chrome.runtime
      .sendMessage({ type: 'GET_SETTINGS' } satisfies ExtensionMessage)
      .catch(() => null)) as { ok?: boolean; settings?: CalmWebSettings } | null;

    if (resp?.ok && resp.settings) {
      this.settings = resp.settings;
      this.overlays.updateSettings(this.settings);
    }

    chrome.runtime.onMessage.addListener((message: ExtensionMessage, _sender, sendResponse) => {
      if (message.type === 'SETTINGS_UPDATED') {
        this.handleSettingsUpdated(message.settings);
        sendResponse({ ok: true });
        return false;
      }
      if (message.type === 'TOGGLE_REVEAL_ALL') {
        this.overlays.setAllRevealed(message.revealed);
        sendResponse({ ok: true });
        return false;
      }
      if (message.type === 'RESCAN_TAB') {
        this.rescanPage();
        sendResponse({ ok: true });
        return false;
      }
      return false;
    });

    if (shouldScanDomain(location.hostname, this.settings)) {
      this.debugLog(
        'info',
        `Active on ${location.hostname} (${this.settings.provider}, threshold ${Math.round(this.settings.threshold * 100)}%, action ${this.settings.action})`,
        undefined,
        { provider: this.settings.provider, threshold: this.settings.threshold, action: this.settings.action },
      );
      this.activateScanning();
    } else {
      this.debugLog('info', `Paused/skipped on ${location.hostname}`);
      this.scheduleReportStats();
    }
  }

  private handleSettingsUpdated(next: CalmWebSettings): void {
    const prev = this.settings;
    const prevActive = shouldScanDomain(location.hostname, prev);
    const nextActive = shouldScanDomain(location.hostname, next);

    const categoryPromptSig = (s: CalmWebSettings) =>
      JSON.stringify(
        s.categories.map((c) => ({
          id: c.id,
          enabled: c.enabled,
          label: c.label,
          description: c.description,
        })),
      );

    const thresholdSig = (s: CalmWebSettings) =>
      JSON.stringify({
        t: s.threshold,
        catT: s.categories.map((c) => [c.id, c.threshold ?? null]),
      });

    const needsModelRescan =
      prev.provider !== next.provider ||
      prev.customContext !== next.customContext ||
      JSON.stringify(prev.scanTypes) !== JSON.stringify(next.scanTypes) ||
      categoryPromptSig(prev) !== categoryPromptSig(next) ||
      JSON.stringify(prev.localBrowser) !== JSON.stringify(next.localBrowser) ||
      JSON.stringify(prev.geminiDecisions) !== JSON.stringify(next.geminiDecisions) ||
      JSON.stringify(prev.systemOneApi) !== JSON.stringify(next.systemOneApi) ||
      JSON.stringify(prev.openaiCompatible) !== JSON.stringify(next.openaiCompatible);

    const thresholdChanged = thresholdSig(prev) !== thresholdSig(next);

    this.settings = next;
    this.overlays.updateSettings(next);

    if (!nextActive) {
      this.deactivateScanning();
      this.overlays.clearAll();
      this.resetTrackingState();
      this.scheduleReportStats();
      return;
    }

    if (!prevActive || needsModelRescan) {
      this.rescanPage();
      return;
    }

    if (thresholdChanged) {
      this.reapplyThresholdsLocally();
    }
  }

  private reapplyThresholdsLocally(): void {
    this.flaggedCount = 0;
    for (const key of Object.keys(this.byCategory)) {
      delete this.byCategory[key];
    }

    for (const [id, prevDecision] of this.decisionsMap) {
      const el = this.elementMap.get(id);
      if (!el || !el.isConnected) continue;

      const updated = reapplyThreshold(prevDecision, this.settings);
      this.decisionsMap.set(id, updated);

      if (updated.flagged) {
        this.flaggedCount += 1;
        this.byCategory[updated.categoryLabel] = (this.byCategory[updated.categoryLabel] ?? 0) + 1;
        this.overlays.applyFlag(id, el, updated);
      } else {
        this.overlays.removeFlag(id);
      }
    }

    this.debugLog(
      'info',
      `Re-applied threshold (${Math.round(this.settings.threshold * 100)}%) locally across ${this.decisionsMap.size} items (0 API calls) -> ${this.flaggedCount} flagged`,
      undefined,
      { items: this.decisionsMap.size, flagged: this.flaggedCount, threshold: this.settings.threshold },
    );

    this.scheduleReportStats();
  }

  private activateScanning(): void {
    if (!this.intersectionObserver) {
      this.intersectionObserver = new IntersectionObserver(
        (entries) => {
          for (const entry of entries) {
            if (!entry.isIntersecting) continue;
            const el = entry.target as HTMLElement;
            const id = el.getAttribute(TRACKED_ATTR);
            if (!id) continue;
            this.intersectionObserver?.unobserve(el);
            const unit = this.unitMap.get(id);
            if (unit) this.enqueueUnit(unit);
          }
        },
        { rootMargin: '260px 0px 260px 0px', threshold: 0.01 },
      );
    }

    if (!this.mutationObserver && document.body) {
      this.mutationObserver = new MutationObserver((mutations) => {
        const hasElementAdditions = mutations.some((m) => m.addedNodes.length > 0);
        if (!hasElementAdditions) return;
        if (this.mutationTimer !== null) window.clearTimeout(this.mutationTimer);
        this.mutationTimer = window.setTimeout(() => {
          this.mutationTimer = null;
          if (shouldScanDomain(location.hostname, this.settings)) {
            this.discover(document.body);
          }
        }, MUTATION_DEBOUNCE_MS);
      });
      this.mutationObserver.observe(document.body, { childList: true, subtree: true });
    }

    if (document.body) {
      this.discover(document.body);
    }
  }

  private deactivateScanning(): void {
    this.intersectionObserver?.disconnect();
    this.intersectionObserver = null;
    this.mutationObserver?.disconnect();
    this.mutationObserver = null;
    if (this.batchTimer !== null) {
      window.clearTimeout(this.batchTimer);
      this.batchTimer = null;
    }
    if (this.mutationTimer !== null) {
      window.clearTimeout(this.mutationTimer);
      this.mutationTimer = null;
    }
  }

  private resetTrackingState(): void {
    for (const el of this.elementMap.values()) {
      el.removeAttribute(TRACKED_ATTR);
    }
    this.elementMap.clear();
    this.unitMap.clear();
    this.decisionsMap.clear();
    this.queuedIds.clear();
    this.pendingBatch.length = 0;
    this.scannedCount = 0;
    this.flaggedCount = 0;
    this.totalLatencyMs = 0;
    this.latencySamples = 0;
    for (const key of Object.keys(this.byCategory)) {
      delete this.byCategory[key];
    }
  }

  private rescanPage(): void {
    this.deactivateScanning();
    this.overlays.clearAll();
    this.resetTrackingState();
    if (shouldScanDomain(location.hostname, this.settings)) {
      this.activateScanning();
    }
    this.debugLog(
      'info',
      `Re-applied threshold (${Math.round(this.settings.threshold * 100)}%) locally across ${this.decisionsMap.size} items (0 API calls) -> ${this.flaggedCount} flagged`,
      undefined,
      { items: this.decisionsMap.size, flagged: this.flaggedCount, threshold: this.settings.threshold },
    );

    this.scheduleReportStats();
  }

  private discover(root: ParentNode): void {
    const candidates = extractCandidates(root, this.settings, location.hostname);
    if (candidates.length > 0) {
      const counts: Record<string, number> = {};
      for (const c of candidates) {
        counts[c.unit.kind] = (counts[c.unit.kind] ?? 0) + 1;
      }
      this.debugLog('info', `Discovered ${candidates.length} content units`, { counts });
    }
    for (const { element, unit } of candidates) {
      this.elementMap.set(unit.id, element);
      this.unitMap.set(unit.id, unit);
      this.intersectionObserver?.observe(element);
    }
  }

  private getTargetBatchSize(): number {
    if (this.settings.batchingEnabled) {
      return Math.max(2, Math.min(16, this.settings.batchSize || 8));
    }
    return DEFAULT_FALLBACK_BATCH_SIZE;
  }

  private enqueueUnit(unit: ContentUnit): void {
    if (this.queuedIds.has(unit.id)) return;
    this.queuedIds.add(unit.id);
    this.pendingBatch.push(unit);

    if (this.pendingBatch.length >= this.getTargetBatchSize()) {
      if (this.batchTimer !== null) {
        window.clearTimeout(this.batchTimer);
        this.batchTimer = null;
      }
      void this.flushBatch();
      return;
    }

    if (this.batchTimer === null) {
      this.batchTimer = window.setTimeout(() => {
        this.batchTimer = null;
        void this.flushBatch();
      }, BATCH_DEBOUNCE_MS);
    }
  }

  private async flushBatch(): Promise<void> {
    if (this.flushing || this.pendingBatch.length === 0) return;
    if (!shouldScanDomain(location.hostname, this.settings)) {
      this.pendingBatch.length = 0;
      return;
    }

    this.flushing = true;
    const units = this.pendingBatch.splice(0, this.getTargetBatchSize());

    try {
      const response = (await chrome.runtime.sendMessage({
        type: 'CLASSIFY_BATCH',
        units,
      } satisfies ExtensionMessage)) as {
        ok?: boolean;
        results?: Record<string, DecisionResult>;
        errors?: Record<string, string>;
      } | null;

      if (response?.ok && response.results) {
        for (const [id, decision] of Object.entries(response.results)) {
          this.handleDecision(id, decision);
        }
      }
      if (response?.errors) {
        for (const [id, errMsg] of Object.entries(response.errors)) {
          this.debugLog('error', `Failed to classify ${id}: ${errMsg}`, { id, element: this.elementMap.get(id) }, { id });
        }
      }
    } catch {
      // Extension context may reload during dev; ignore cleanly
    } finally {
      this.flushing = false;
      this.scheduleReportStats();
      if (this.pendingBatch.length > 0) {
        void this.flushBatch();
      }
    }
  }

  private handleDecision(id: string, decision: DecisionResult): void {
    const el = this.elementMap.get(id);
    if (!el || !el.isConnected) return;

    this.decisionsMap.set(id, decision);
    this.scannedCount += 1;
    if (!decision.cached && decision.latencyMs > 0) {
      this.totalLatencyMs += decision.latencyMs;
      this.latencySamples += 1;
    }

    if (decision.flagged) {
      this.flaggedCount += 1;
      this.byCategory[decision.categoryLabel] = (this.byCategory[decision.categoryLabel] ?? 0) + 1;
      this.overlays.applyFlag(id, el, decision);
    }

    if (this.settings.debugMode) {
      const unit = this.unitMap.get(id);
      const snippet = (unit?.text || '').slice(0, 72);
      const pct = Math.round(decision.score * 100);
      const timing = decision.cached ? 'cached' : `${decision.latencyMs}ms`;
      this.debugLog(
        'info',
        `${decision.flagged ? 'FLAGGED' : 'SAFE'} (${pct}% · ${decision.categoryLabel}) · ${timing} · ${unit?.kind ?? 'text'} · "${snippet}"`,
        {
          element: el,
          score: decision.score,
          category: decision.categoryId,
          provider: decision.provider,
          model: decision.model,
          modality: decision.modality,
          cached: Boolean(decision.cached),
          trace: decision.trace,
        },
      );
    }
  }

  private scheduleReportStats(): void {
    if (this.statsTimer !== null) return;
    this.statsTimer = window.setTimeout(() => {
      this.statsTimer = null;
      chrome.runtime
        .sendMessage({
          type: 'REPORT_PAGE_STATS',
          stats: {
            domain: location.hostname,
            scanned: this.scannedCount,
            flagged: this.flaggedCount,
            revealed: this.overlays.getRevealedCount(),
            byCategory: { ...this.byCategory },
            avgLatencyMs:
              this.latencySamples > 0 ? Math.round(this.totalLatencyMs / this.latencySamples) : 0,
            lastUpdated: Date.now(),
          },
        } satisfies ExtensionMessage)
        .catch(() => {});
    }, 250);
  }
}

const controller = new CalmWebPageController();
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', () => void controller.start(), { once: true });
} else {
  void controller.start();
}
