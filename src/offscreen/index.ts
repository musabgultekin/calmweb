import { LocalBrowserDecisionRunner } from '../decision/providers/local-browser';
import type { ExtensionMessage, ModelStatus } from '../shared/types';

function broadcastStatus(status: ModelStatus): void {
  chrome.runtime
    .sendMessage({
      type: 'OFFSCREEN_STATUS_UPDATE',
      status,
    } satisfies ExtensionMessage)
    .catch(() => {
      // Ignore if service worker is waking up or no listeners are attached
    });
}

const runner = new LocalBrowserDecisionRunner(broadcastStatus);

chrome.runtime.onMessage.addListener((message: ExtensionMessage, _sender, sendResponse) => {
  if (!message || !('target' in message) || message.target !== 'offscreen') {
    return false;
  }

  if (message.type === 'OFFSCREEN_PRELOAD') {
    const debug = Boolean(message.settings.debugMode);
    if (debug) {
      console.info('[CalmWeb:offscreen] Preloading local model', message.settings.localBrowser);
    }
    runner
      .preload(message.settings)
      .then((status) => {
        if (debug) console.info('[CalmWeb:offscreen] Local model ready', status);
        sendResponse({ ok: true, status });
      })
      .catch((err: unknown) => {
        const msg = err instanceof Error ? err.message : String(err);
        if (debug) console.error('[CalmWeb:offscreen] Preload failed:', msg);
        sendResponse({
          ok: false,
          error: msg,
          status: runner.getStatus(),
        });
      });
    return true;
  }

  if (message.type === 'OFFSCREEN_CLASSIFY') {
    const debug = Boolean(message.settings.debugMode);
    runner
      .classify(message.unit, message.settings)
      .then((result) => {
        if (debug) {
          console.info(
            `[CalmWeb:offscreen] ${result.flagged ? 'FLAGGED' : 'SAFE'} (${Math.round(result.score * 100)}%) in ${result.latencyMs}ms`,
            { model: result.model, modality: result.modality, trace: result.trace },
          );
        }
        sendResponse({ ok: true, result });
      })
      .catch((err: unknown) => {
        const msg = err instanceof Error ? err.message : String(err);
        if (debug) console.error('[CalmWeb:offscreen] Classification failed:', msg);
        sendResponse({
          ok: false,
          error: msg,
        });
      });
    return true;
  }

  if (message.type === 'OFFSCREEN_DISPOSE') {
    runner
      .disposeAll()
      .then(() => sendResponse({ ok: true }))
      .catch((err: unknown) =>
        sendResponse({
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        }),
      );
    return true;
  }

  return false;
});
