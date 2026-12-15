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
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Inter, sans-serif;
}

.cw-slot {
  position: fixed;
  box-sizing: border-box;
  pointer-events: none;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 8px;
  transition: opacity 180ms ease;
}

.cw-slot.cw-revealed {
  align-items: flex-start;
  justify-content: flex-end;
  padding: 6px;
}

.cw-pill {
  pointer-events: auto;
  display: inline-flex;
  align-items: center;
  gap: 8px;
  max-width: min(100%, 420px);
  padding: 7px 12px;
  border-radius: 999px;
  background: rgba(15, 23, 42, 0.84);
  color: #f8fafc;
  border: 1px solid rgba(148, 163, 184, 0.28);
  box-shadow: 0 8px 24px rgba(15, 23, 42, 0.28);
  backdrop-filter: blur(10px);
  -webkit-backdrop-filter: blur(10px);
  font-size: 12px;
  line-height: 1.3;
  letter-spacing: 0.01em;
}

.cw-pill.cw-mini {
  padding: 4px 9px;
  font-size: 11px;
  background: rgba(15, 23, 42, 0.72);
  opacity: 0.82;
}

.cw-pill.cw-mini:hover {
  opacity: 1;
}

.cw-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: #38bdf8;
  flex-shrink: 0;
}

.cw-label {
  font-weight: 600;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.cw-conf {
  color: #94a3b8;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.cw-btn {
  appearance: none;
  border: none;
  background: rgba(56, 189, 248, 0.2);
  color: #e0f2fe;
  font: inherit;
  font-weight: 600;
  font-size: 11px;
  padding: 3px 9px;
  border-radius: 999px;
  cursor: pointer;
  white-space: nowrap;
  transition: background 140ms ease, color 140ms ease;
}

.cw-btn:hover {
  background: rgba(56, 189, 248, 0.36);
  color: #ffffff;
}

.cw-replace-card {
  pointer-events: auto;
  width: 100%;
  height: 100%;
  min-height: 54px;
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: 14px 18px;
  border-radius: 12px;
  background: linear-gradient(135deg, rgba(240, 249, 255, 0.96), rgba(236, 253, 245, 0.96));
  border: 1px solid rgba(56, 189, 248, 0.28);
  box-shadow: 0 4px 16px rgba(15, 23, 42, 0.08);
  color: #0f172a;
  text-align: center;
}

@media (prefers-color-scheme: dark) {
  .cw-replace-card {
    background: linear-gradient(135deg, rgba(15, 23, 42, 0.95), rgba(17, 36, 46, 0.95));
    border-color: rgba(56, 189, 248, 0.24);
    color: #e2e8f0;
  }
}

.cw-replace-quote {
  font-size: 13px;
  font-weight: 500;
  line-height: 1.45;
  max-width: 52ch;
}

.cw-replace-meta {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  font-size: 11px;
  color: #64748b;
}

@media (prefers-color-scheme: dark) {
  .cw-replace-meta {
    color: #94a3b8;
  }
}

.cw-replace-card .cw-btn {
  background: rgba(14, 116, 144, 0.14);
  color: #0e7490;
}

@media (prefers-color-scheme: dark) {
  .cw-replace-card .cw-btn {
    background: rgba(56, 189, 248, 0.18);
    color: #bae6fd;
  }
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
      const pill = document.createElement('div');
      pill.className = 'cw-pill cw-mini';

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'cw-btn';
      btn.textContent = 'Re-shield';
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        entry.revealed = false;
        this.applyTargetAttributes(entry);
        this.renderOverlayContent(entry);
        this.scheduleSync();
        this.onRevealChange?.();
      });

      pill.appendChild(btn);
      slot.appendChild(pill);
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
          ? `Shielded · ${entry.decision.categoryLabel}`
          : 'Shielded by CalmWeb';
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
      showBtn.className = 'cw-btn';
      showBtn.textContent = 'Show original';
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

    // Default: blur pill
    const pill = document.createElement('div');
    pill.className = 'cw-pill';

    const dot = document.createElement('span');
    dot.className = 'cw-dot';
    pill.appendChild(dot);

    const label = document.createElement('span');
    label.className = 'cw-label';
    label.textContent = this.settings.showCategoryBadge ? entry.decision.categoryLabel : 'CalmWeb Shield';
    pill.appendChild(label);

    if (this.settings.showConfidence) {
      const conf = document.createElement('span');
      conf.className = 'cw-conf';
      conf.textContent = confPct;
      pill.appendChild(conf);
    }

    const showBtn = document.createElement('button');
    showBtn.type = 'button';
    showBtn.className = 'cw-btn';
    showBtn.textContent = 'Reveal';
    showBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      entry.revealed = true;
      this.applyTargetAttributes(entry);
      this.renderOverlayContent(entry);
      this.scheduleSync();
      this.onRevealChange?.();
    });

    pill.appendChild(showBtn);
    slot.appendChild(pill);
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
