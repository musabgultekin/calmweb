import { CALM_QUOTES } from '../shared/defaults';
import type { CalmWebSettings, DecisionResult } from '../shared/types';

interface FlaggedEntry {
  id: string;
  element: HTMLElement;
  decision: DecisionResult;
  revealed: boolean;
  overlayEl: HTMLDivElement;
}

const LAYER_TAG = 'calmweb-overlay-layer';

const SHADOW_STYLES = `
:host {
  all: initial;
  position: fixed;
  inset: 0;
  pointer-events: none;
  z-index: 2147483640;
  font-family: -apple-system, BlinkMacSystemFont, "Inter", "Segoe UI", Roboto, sans-serif;
  -webkit-font-smoothing: antialiased;
  --cw-surface: rgba(255, 255, 255, 0.90);
  --cw-surface-solid: rgba(250, 250, 250, 0.96);
  --cw-border: rgba(24, 24, 27, 0.11);
  --cw-divider: rgba(24, 24, 27, 0.10);
  --cw-text: #18181b;
  --cw-muted: #71717a;
  --cw-hover: rgba(24, 24, 27, 0.06);
  --cw-shadow: 0 1px 2px rgba(0, 0, 0, 0.05), 0 6px 16px rgba(0, 0, 0, 0.06);
}

@media (prefers-color-scheme: dark) {
  :host {
    --cw-surface: rgba(24, 24, 27, 0.88);
    --cw-surface-solid: rgba(24, 24, 27, 0.95);
    --cw-border: rgba(255, 255, 255, 0.11);
    --cw-divider: rgba(255, 255, 255, 0.10);
    --cw-text: #f4f4f5;
    --cw-muted: #a1a1aa;
    --cw-hover: rgba(255, 255, 255, 0.09);
    --cw-shadow: 0 1px 2px rgba(0, 0, 0, 0.25), 0 8px 20px rgba(0, 0, 0, 0.28);
  }
}

.cw-slot {
  position: fixed;
  box-sizing: border-box;
  pointer-events: none;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 8px;
  transition: opacity 150ms ease;
}

.cw-slot.cw-revealed {
  align-items: flex-start;
  justify-content: flex-end;
  padding: 6px;
}

.cw-bar {
  pointer-events: auto;
  display: inline-flex;
  align-items: center;
  max-width: min(100%, 380px);
  height: 30px;
  padding: 0 4px 0 11px;
  border-radius: 8px;
  background: var(--cw-surface);
  color: var(--cw-text);
  border: 1px solid var(--cw-border);
  box-shadow: var(--cw-shadow);
  backdrop-filter: blur(12px) saturate(1.15);
  -webkit-backdrop-filter: blur(12px) saturate(1.15);
  font-size: 12px;
  line-height: 1;
  letter-spacing: -0.008em;
}

.cw-bar.cw-mini {
  height: 24px;
  padding: 0 3px;
  border-radius: 6px;
  opacity: 0.65;
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.08);
  transition: opacity 140ms ease;
}

.cw-bar.cw-mini:hover {
  opacity: 1;
}

.cw-meta {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  padding-right: 9px;
}

.cw-label {
  font-weight: 500;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.cw-conf {
  color: var(--cw-muted);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.cw-sep {
  width: 1px;
  height: 14px;
  background: var(--cw-divider);
  flex-shrink: 0;
}

.cw-btn {
  appearance: none;
  border: none;
  background: transparent;
  color: var(--cw-text);
  font: inherit;
  font-size: 11.5px;
  font-weight: 500;
  height: 22px;
  padding: 0 8px;
  margin-left: 3px;
  border-radius: 5px;
  cursor: pointer;
  white-space: nowrap;
  transition: background 120ms ease, color 120ms ease;
}

.cw-btn:hover {
  background: var(--cw-hover);
}

.cw-btn:focus-visible {
  outline: 1.5px solid var(--cw-muted);
  outline-offset: 1px;
}

.cw-bar.cw-mini .cw-btn {
  margin-left: 0;
  height: 18px;
  padding: 0 6px;
  font-size: 11px;
  color: var(--cw-muted);
}

.cw-bar.cw-mini .cw-btn:hover {
  color: var(--cw-text);
}

.cw-replace-card {
  pointer-events: auto;
  width: 100%;
  height: 100%;
  min-height: 52px;
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 6px;
  padding: 14px 20px;
  border-radius: 10px;
  background: var(--cw-surface-solid);
  border: 1px solid var(--cw-border);
  color: var(--cw-text);
  text-align: center;
  letter-spacing: -0.008em;
}

.cw-replace-quote {
  font-size: 13px;
  font-weight: 450;
  line-height: 1.45;
  max-width: 52ch;
}

.cw-replace-meta {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  font-size: 11.5px;
  color: var(--cw-muted);
  font-variant-numeric: tabular-nums;
}

.cw-link-btn {
  appearance: none;
  border: none;
  background: transparent;
  color: var(--cw-muted);
  font: inherit;
  font-size: 11.5px;
  font-weight: 500;
  padding: 2px 5px;
  border-radius: 4px;
  cursor: pointer;
  transition: color 120ms ease, background 120ms ease;
}

.cw-link-btn:hover {
  color: var(--cw-text);
  background: var(--cw-hover);
}

.cw-replace-card.cw-minimal {
  flex-direction: row;
  justify-content: space-between;
  padding: 8px 14px;
  text-align: left;
}
`;

function pickCalmQuote(seedId: string): string {
  let sum = 0;
  for (let i = 0; i < seedId.length; i += 1) {
    sum += seedId.charCodeAt(i);
  }
  return CALM_QUOTES[sum % CALM_QUOTES.length];
}

/**
 * Renders non-invasive Shadow DOM overlays anchored over flagged elements without
 * injecting children into host React/Vue/Next.js trees.
 */
export class CalmOverlayManager {
  private readonly entries = new Map<string, FlaggedEntry>();
  private host: HTMLElement | null = null;
  private shadow: ShadowRoot | null = null;
  private rafPending = false;
  private settings: CalmWebSettings;
  private readonly onRevealChange?: () => void;

  private readonly boundSchedule = () => this.scheduleSync();

  constructor(settings: CalmWebSettings, onRevealChange?: () => void) {
    this.settings = settings;
    this.onRevealChange = onRevealChange;
  }

  private ensureLayer(): ShadowRoot {
    if (this.shadow && this.host?.isConnected) {
      return this.shadow;
    }

    const host = document.createElement(LAYER_TAG);
    const shadow = host.attachShadow({ mode: 'open' });
    const style = document.createElement('style');
    style.textContent = SHADOW_STYLES;
    shadow.appendChild(style);
    document.documentElement.appendChild(host);

    this.host = host;
    this.shadow = shadow;

    window.addEventListener('scroll', this.boundSchedule, { passive: true, capture: true });
    window.addEventListener('resize', this.boundSchedule, { passive: true });
    return shadow;
  }

  updateSettings(settings: CalmWebSettings): void {
    this.settings = settings;
    document.documentElement.style.setProperty('--calmweb-blur', `${settings.blurStrengthPx}px`);
    for (const entry of this.entries.values()) {
      this.applyTargetAttributes(entry);
      this.renderOverlayContent(entry);
    }
    this.scheduleSync();
  }

  applyFlag(id: string, element: HTMLElement, decision: DecisionResult): void {
    const existing = this.entries.get(id);
    if (existing) {
      existing.decision = decision;
      this.applyTargetAttributes(existing);
      this.renderOverlayContent(existing);
      this.scheduleSync();
      return;
    }

    const shadow = this.ensureLayer();
    document.documentElement.style.setProperty('--calmweb-blur', `${this.settings.blurStrengthPx}px`);

    const overlayEl = document.createElement('div');
    overlayEl.className = 'cw-slot';
    shadow.appendChild(overlayEl);

    const entry: FlaggedEntry = {
      id,
      element,
      decision,
      revealed: false,
      overlayEl,
    };

    this.entries.set(id, entry);
    this.applyTargetAttributes(entry);
    this.renderOverlayContent(entry);
    this.scheduleSync();
  }

  setAllRevealed(revealed: boolean): void {
    for (const entry of this.entries.values()) {
      entry.revealed = revealed;
      this.applyTargetAttributes(entry);
      this.renderOverlayContent(entry);
    }
    this.scheduleSync();
    this.onRevealChange?.();
  }

  getRevealedCount(): number {
    let count = 0;
    for (const entry of this.entries.values()) {
      if (entry.revealed) count += 1;
    }
    return count;
  }

  removeFlag(id: string): void {
    const entry = this.entries.get(id);
    if (!entry) return;
    this.clearTargetAttributes(entry.element);
    entry.overlayEl.remove();
    this.entries.delete(id);
    this.scheduleSync();
  }

  clearAll(): void {
    for (const entry of this.entries.values()) {
      this.clearTargetAttributes(entry.element);
      entry.overlayEl.remove();
    }
    this.entries.clear();
  }

  destroy(): void {
    this.clearAll();
    window.removeEventListener('scroll', this.boundSchedule, true);
    window.removeEventListener('resize', this.boundSchedule);
    this.host?.remove();
    this.host = null;
    this.shadow = null;
  }

  private clearTargetAttributes(el: HTMLElement): void {
    el.removeAttribute('data-calmweb-state');
    el.removeAttribute('data-calmweb-hover-reveal');
  }

  private applyTargetAttributes(entry: FlaggedEntry): void {
    const el = entry.element;
    if (entry.revealed) {
      el.setAttribute('data-calmweb-state', 'revealed');
      el.removeAttribute('data-calmweb-hover-reveal');
      return;
    }

    if (this.settings.action === 'blur') {
      el.setAttribute('data-calmweb-state', 'blurred');
      if (this.settings.revealOnHover) {
        el.setAttribute('data-calmweb-hover-reveal', 'true');
      } else {
        el.removeAttribute('data-calmweb-hover-reveal');
      }
    } else if (this.settings.action === 'hide') {
      el.setAttribute('data-calmweb-state', 'hidden');
      el.removeAttribute('data-calmweb-hover-reveal');
    } else {
      el.setAttribute('data-calmweb-state', 'replaced');
      el.removeAttribute('data-calmweb-hover-reveal');
    }
  }

  private renderOverlayContent(entry: FlaggedEntry): void {
    const slot = entry.overlayEl;
    slot.replaceChildren();
    slot.classList.toggle('cw-revealed', entry.revealed);

    const confPct = `${Math.round(entry.decision.score * 100)}%`;

    if (entry.revealed) {
      const bar = document.createElement('div');
      bar.className = 'cw-bar cw-mini';

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'cw-btn';
      btn.textContent = 'Hide';
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        entry.revealed = false;
        this.applyTargetAttributes(entry);
        this.renderOverlayContent(entry);
        this.scheduleSync();
        this.onRevealChange?.();
      });

      bar.appendChild(btn);
      slot.appendChild(bar);
      return;
    }

    if (this.settings.action === 'hide') {
      slot.style.display = 'none';
      return;
    }

    if (this.settings.action === 'replace') {
      const card = document.createElement('div');
      card.className =
        this.settings.replaceStyle === 'minimal' ? 'cw-replace-card cw-minimal' : 'cw-replace-card';

      const textEl = document.createElement('div');
      textEl.className = 'cw-replace-quote';
      if (this.settings.replaceStyle === 'custom') {
        textEl.textContent = this.settings.customReplaceText;
      } else if (this.settings.replaceStyle === 'minimal') {
        textEl.textContent = this.settings.showCategoryBadge
          ? `Hidden · ${entry.decision.categoryLabel}`
          : 'Hidden by CalmWeb';
      } else {
        textEl.textContent = pickCalmQuote(entry.id);
      }

      const meta = document.createElement('div');
      meta.className = 'cw-replace-meta';

      if (this.settings.replaceStyle !== 'minimal' && this.settings.showCategoryBadge) {
        const badge = document.createElement('span');
        badge.textContent = this.settings.showConfidence
          ? `${entry.decision.categoryLabel} · ${confPct}`
          : entry.decision.categoryLabel;
        meta.appendChild(badge);
      } else if (this.settings.replaceStyle === 'minimal' && this.settings.showConfidence) {
        const conf = document.createElement('span');
        conf.textContent = confPct;
        meta.appendChild(conf);
      }

      const showBtn = document.createElement('button');
      showBtn.type = 'button';
      showBtn.className = 'cw-link-btn';
      showBtn.textContent = 'Show';
      showBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        entry.revealed = true;
        this.applyTargetAttributes(entry);
        this.renderOverlayContent(entry);
        this.scheduleSync();
        this.onRevealChange?.();
      });

      meta.appendChild(showBtn);
      card.appendChild(textEl);
      card.appendChild(meta);
      slot.appendChild(card);
      return;
    }

    // Default: crisp, restrained neutral bar
    const bar = document.createElement('div');
    bar.className = 'cw-bar';

    const meta = document.createElement('div');
    meta.className = 'cw-meta';

    const label = document.createElement('span');
    label.className = 'cw-label';
    label.textContent = this.settings.showCategoryBadge ? entry.decision.categoryLabel : 'Hidden content';
    meta.appendChild(label);

    if (this.settings.showConfidence) {
      const conf = document.createElement('span');
      conf.className = 'cw-conf';
      conf.textContent = confPct;
      meta.appendChild(conf);
    }

    const sep = document.createElement('span');
    sep.className = 'cw-sep';

    const showBtn = document.createElement('button');
    showBtn.type = 'button';
    showBtn.className = 'cw-btn';
    showBtn.textContent = 'Show';
    showBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      entry.revealed = true;
      this.applyTargetAttributes(entry);
      this.renderOverlayContent(entry);
      this.scheduleSync();
      this.onRevealChange?.();
    });

    bar.append(meta, sep, showBtn);
    slot.appendChild(bar);
  }

  scheduleSync(): void {
    if (this.rafPending) return;
    this.rafPending = true;
    requestAnimationFrame(() => {
      this.rafPending = false;
      this.syncPositions();
    });
  }

  private syncPositions(): void {
    const vw = window.innerWidth;
    const vh = window.innerHeight;

    for (const [id, entry] of this.entries) {
      if (!entry.element.isConnected) {
        entry.overlayEl.remove();
        this.entries.delete(id);
        continue;
      }

      if (!entry.revealed && this.settings.action === 'hide') {
        entry.overlayEl.style.display = 'none';
        continue;
      }

      const rect = entry.element.getBoundingClientRect();
      const offscreen =
        rect.width < 12 ||
        rect.height < 12 ||
        rect.bottom < 0 ||
        rect.top > vh ||
        rect.right < 0 ||
        rect.left > vw;

      if (offscreen) {
        entry.overlayEl.style.display = 'none';
        continue;
      }

      const top = Math.max(0, rect.top);
      const left = Math.max(0, rect.left);
      const right = Math.min(vw, rect.right);
      const bottom = Math.min(vh, rect.bottom);

      entry.overlayEl.style.display = 'flex';
      entry.overlayEl.style.top = `${top}px`;
      entry.overlayEl.style.left = `${left}px`;
      entry.overlayEl.style.width = `${Math.max(0, right - left)}px`;
      entry.overlayEl.style.height = `${Math.max(0, bottom - top)}px`;
    }
  }
}
