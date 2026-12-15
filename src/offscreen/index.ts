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
    runner
      .preload(message.settings)
      .then((status) => sendResponse({ ok: true, status }))
      .catch((err: unknown) =>
        sendResponse({
          ok: false,
          error: err instanceof Error ? err.message : String(err),
          status: runner.getStatus(),
        }),
      );
    return true;
  }

  if (message.type === 'OFFSCREEN_CLASSIFY') {
    runner
      .classify(message.unit, message.settings)
      .then((result) => sendResponse({ ok: true, result }))
      .catch((err: unknown) =>
        sendResponse({
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        }),
      );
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
