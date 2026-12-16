import { domainMatchesList, shouldScanDomain } from '../shared/storage';
import type {
  CalmWebSettings,
  ExtensionMessage,
  FlagAction,
  ModelStatus,
  PageStats,
} from '../shared/types';

let currentSettings: CalmWebSettings | null = null;
let activeHostname = '';
let allRevealed = false;
let statusPollId: number | null = null;

function el<T extends HTMLElement>(id: string): T {
  const node = document.getElementById(id);
  if (!node) throw new Error(`Missing element #${id}`);
  return node as T;
}

function formatBytes(bytes?: number): string {
  if (!bytes || bytes <= 0) return '';
  const mb = bytes / (1024 * 1024);
  return mb >= 1024 ? `${(mb / 1024).toFixed(2)} GB` : `${mb.toFixed(0)} MB`;
}

async function send<T>(message: ExtensionMessage): Promise<T> {
  return chrome.runtime.sendMessage(message) as Promise<T>;
}

function renderSettings(settings: CalmWebSettings): void {
  el<HTMLInputElement>('global-enabled').checked = settings.enabled;

  document.querySelectorAll<HTMLButtonElement>('.seg-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.action === settings.action);
  });

  const pct = Math.round(settings.threshold * 100);
  el<HTMLInputElement>('threshold-slider').value = String(pct);
  el<HTMLSpanElement>('threshold-value').textContent = `${pct}%`;

  const domainEl = el<HTMLElement>('site-domain');
  const toggleBtn = el<HTMLButtonElement>('site-toggle-btn');

  if (!activeHostname) {
    domainEl.textContent = 'Browser page';
    toggleBtn.disabled = true;
    toggleBtn.textContent = 'N/A';
  } else {
    domainEl.textContent = activeHostname;
    toggleBtn.disabled = false;
    const active = shouldScanDomain(activeHostname, settings);
    toggleBtn.textContent = active ? 'Pause site' : 'Shield site';
  }
}

function renderModelStatus(status: ModelStatus): void {
  const dot = el<HTMLSpanElement>('model-dot');
  const label = el<HTMLSpanElement>('model-label');
  const preloadBtn = el<HTMLButtonElement>('preload-btn');
  const progressWrap = el<HTMLDivElement>('progress-wrap');
  const progressFill = el<HTMLDivElement>('progress-fill');
  const progressText = el<HTMLSpanElement>('progress-text');
  const errorEl = el<HTMLParagraphElement>('model-error');

  dot.dataset.state = status.state;
  const providerTag =
    status.provider === 'local-browser'
      ? 'Local'
      : status.provider === 'gemini-decisions'
        ? 'Gemini'
        : status.provider === 'system-one-api'
          ? 'Decision API'
          : 'OpenAI API';
  const shortModel = status.model.split('/').pop() || status.model;
  const deviceSuffix = status.device ? ` · ${status.device}` : '';
  label.textContent = `${providerTag} · ${shortModel}${deviceSuffix}`;

  preloadBtn.hidden = !(status.provider === 'local-browser' && status.state === 'idle');

  if (status.state === 'loading') {
    progressWrap.hidden = false;
    const pct = Math.max(0, Math.min(100, status.progress));
    progressFill.style.width = `${pct}%`;
    const sizeInfo =
      status.loadedBytes && status.totalBytes
        ? ` (${formatBytes(status.loadedBytes)} / ${formatBytes(status.totalBytes)})`
        : '';
    progressText.textContent = `Loading local model… ${pct}%${sizeInfo}`;
  } else {
    progressWrap.hidden = true;
  }

  if (status.state === 'error' && status.error) {
    errorEl.hidden = false;
    errorEl.textContent = status.error;
  } else {
    errorEl.hidden = true;
  }
}

function renderStats(stats: PageStats | null): void {
  el<HTMLSpanElement>('stat-scanned').textContent = String(stats?.scanned ?? 0);
  el<HTMLSpanElement>('stat-flagged').textContent = String(stats?.flagged ?? 0);
  el<HTMLSpanElement>('stat-latency').textContent =
    stats && stats.avgLatencyMs > 0 ? String(stats.avgLatencyMs) : '—';

  const chips = el<HTMLDivElement>('category-chips');
  chips.replaceChildren();
  if (stats?.byCategory) {
    for (const [label, count] of Object.entries(stats.byCategory)) {
      const chip = document.createElement('span');
      chip.className = 'chip';
      chip.textContent = `${label}: ${count}`;
      chips.appendChild(chip);
    }
  }

  const revealBtn = el<HTMLButtonElement>('reveal-all-btn');
  allRevealed = Boolean(stats && stats.flagged > 0 && stats.revealed >= stats.flagged);
  revealBtn.textContent = allRevealed ? 'Re-shield' : 'Reveal all';
}

async function persistSettings(next: CalmWebSettings): Promise<void> {
  currentSettings = next;
  renderSettings(next);
  const resp = await send<{ ok: boolean; settings?: CalmWebSettings }>({
    type: 'SAVE_SETTINGS',
    settings: next,
  });
  if (resp.ok && resp.settings) {
    currentSettings = resp.settings;
    renderSettings(resp.settings);
  }
}

async function refreshStatusAndStats(): Promise<void> {
  const [statusResp, statsResp] = await Promise.all([
    send<{ ok: boolean; status?: ModelStatus }>({ type: 'GET_MODEL_STATUS' }),
    send<{ ok: boolean; stats?: PageStats | null }>({ type: 'GET_PAGE_STATS' }),
  ]);
  if (statusResp?.ok && statusResp.status) {
    renderModelStatus(statusResp.status);
  }
  if (statsResp?.ok) {
    renderStats(statsResp.stats ?? null);
  }
}

async function init(): Promise<void> {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab?.url) {
    try {
      const parsed = new URL(tab.url);
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        activeHostname = parsed.hostname.replace(/^www\./, '');
      }
    } catch {
      activeHostname = '';
    }
  }

  const settingsResp = await send<{ ok: boolean; settings?: CalmWebSettings }>({
    type: 'GET_SETTINGS',
  });
  if (settingsResp?.ok && settingsResp.settings) {
    currentSettings = settingsResp.settings;
    renderSettings(currentSettings);
  }

  await refreshStatusAndStats();

  // Poll status smoothly while popup is open so download progress bars update live
  statusPollId = window.setInterval(() => void refreshStatusAndStats(), 900);
  window.addEventListener('unload', () => {
    if (statusPollId !== null) window.clearInterval(statusPollId);
  });

  el<HTMLInputElement>('global-enabled').addEventListener('change', (e) => {
    if (!currentSettings) return;
    const enabled = (e.target as HTMLInputElement).checked;
    void persistSettings({ ...currentSettings, enabled });
  });

  document.querySelectorAll<HTMLButtonElement>('.seg-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (!currentSettings) return;
      const action = btn.dataset.action as FlagAction;
      void persistSettings({ ...currentSettings, action });
    });
  });

  const slider = el<HTMLInputElement>('threshold-slider');
  slider.addEventListener('input', () => {
    el<HTMLSpanElement>('threshold-value').textContent = `${slider.value}%`;
  });
  slider.addEventListener('change', () => {
    if (!currentSettings) return;
    void persistSettings({ ...currentSettings, threshold: Number(slider.value) / 100 });
  });

  el<HTMLButtonElement>('site-toggle-btn').addEventListener('click', () => {
    if (!currentSettings || !activeHostname) return;
    const settings = structuredClone(currentSettings);
    if (settings.siteRuleMode === 'all-except-allowlist') {
      if (domainMatchesList(activeHostname, settings.allowlist)) {
        settings.allowlist = settings.allowlist.filter(
          (d) => d !== activeHostname && !activeHostname.endsWith(`.${d}`),
        );
      } else {
        settings.allowlist = [...settings.allowlist, activeHostname];
      }
    } else {
      if (domainMatchesList(activeHostname, settings.blocklist)) {
        settings.blocklist = settings.blocklist.filter(
          (d) => d !== activeHostname && !activeHostname.endsWith(`.${d}`),
        );
      } else {
        settings.blocklist = [...settings.blocklist, activeHostname];
      }
    }
    void persistSettings(settings);
  });

  el<HTMLButtonElement>('preload-btn').addEventListener('click', async () => {
    const btn = el<HTMLButtonElement>('preload-btn');
    btn.disabled = true;
    btn.textContent = 'Starting…';
    await send({ type: 'PRELOAD_LOCAL_MODEL' });
    btn.disabled = false;
    btn.textContent = 'Preload';
    await refreshStatusAndStats();
  });

  el<HTMLButtonElement>('reveal-all-btn').addEventListener('click', async () => {
    allRevealed = !allRevealed;
    await send({ type: 'TOGGLE_REVEAL_ALL', revealed: allRevealed });
    await refreshStatusAndStats();
  });

  el<HTMLButtonElement>('rescan-btn').addEventListener('click', async () => {
    await send({ type: 'RESCAN_TAB' });
    await refreshStatusAndStats();
  });

  el<HTMLButtonElement>('open-options-btn').addEventListener('click', () => {
    void chrome.runtime.openOptionsPage();
  });
}

void init();
