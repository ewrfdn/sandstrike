/**
 * SYSTEM CONFIG — second-level settings overlay (settings + controls legend).
 *
 * Split out of the old monolithic `src/ui.js`. This module is presentation only:
 * the UI core owns the settings store, persistence, setters and the delegated
 * click/input listener for actions, choices and range inputs. Here we render
 * the overlay, keep every copy in sync with `ui.settings` and manage open/close +
 * focus restore.
 *
 * The settings surface deliberately separates:
 *   - RENDER RESOLUTION (50-200%, independent of quality),
 *   - RENDER QUALITY (effect budgets only),
 *   - ANTI-ALIASING (one rendering mode),
 *   - EFFECTS (one switch per visual effect, all persisted).
 *
 * Module map: see `.scratch/ui-refactor-contract.md` § settings.js
 *   markup: `.settings > .settings-scrim + .settings-card > head/body/foot`
 *   body:   `.panel--settings` (rows) + `.panel--controls` (legend)
 */
import {
  CONTROLS,
  TOUCH_CONTROLS,
  PAD_CONTROLS,
  padGlyphsFor,
  q,
  qa,
} from './shared.js';
import { ANTIALIASING_OPTIONS, RESOLUTION_OPTIONS } from '../config/video.js';
import { FRAME_RATE_LIMIT_OPTIONS } from '../core/index.js';

/**
 * Every visual effect gets its own switch. `key` is the persisted settings key
 * (see `EFFECT_KEYS` in src/config/video.js); `action` is the delegated
 * `[data-action]` used by the UI core.
 */
const EFFECT_UI = Object.freeze([
  { key: 'shadows', action: 'shadows', en: 'SHADOWS', cn: '阴影', title: '动态阴影：关闭后不再渲染阴影贴图 // Dynamic shadow maps' },
  { key: 'bloom', en: 'BLOOM', cn: '泛光', title: '高光泛光 // HDR bloom' },
  { key: 'rays', en: 'SUN SHAFTS', cn: '太阳光柱', title: '体积太阳光柱 // Volumetric god rays' },
  { key: 'ao', en: 'AO', cn: '环境光遮蔽', title: '屏幕空间环境光遮蔽 // Screen-space ambient occlusion' },
  { key: 'ssr', en: 'REFLECTIONS', cn: '反射', title: '屏幕空间反射 // Screen-space reflections' },
  { key: 'ssgi', en: 'GLOBAL GI', cn: '全局光照', title: '屏幕空间全局光照 // Screen-space global illumination' },
  { key: 'grainOn', action: 'grainOn', en: 'FILM GRAIN', cn: '胶片颗粒', title: '胶片颗粒开关；强度由下方滑杆控制 // Film grain (amount below)' },
  { key: 'vignette', en: 'VIGNETTE', cn: '暗角', title: '镜头暗角 // Lens vignette' },
  { key: 'aberration', en: 'CHROMATIC AB', cn: '色差', title: '镜头色差 // Chromatic aberration' },
]);

/** Markup for one SYSTEM CONFIG overlay. */
export function settingsMarkup(scope) {
  const resolutionButtons = RESOLUTION_OPTIONS.map((option) => (
    `<button type="button" data-resolution-value="${option.value}" title="${option.title}">${option.label}</button>`
  )).join('');
  const frameRateLimitButtons = FRAME_RATE_LIMIT_OPTIONS.map((limit) => (
    `<button type="button" data-frame-rate-limit-value="${limit}" aria-label="${limit ? `${limit} FPS` : '不限帧率 / Unlimited frame rate'}">${limit || '不限'}</button>`
  )).join('');
  const antialiasingOptions = ANTIALIASING_OPTIONS.map((option) => (
    `<option value="${option.value}" title="${option.title}">${option.label}</option>`
  )).join('');
  const effectButtons = EFFECT_UI.map((effect) => {
    const action = effect.action || effect.key;
    return `
    <button type="button" class="set-effect is-on" data-action="${action}" data-effect="${effect.key}" aria-pressed="true" title="${effect.title}">
      <span class="toggle-dot"></span>
      <span class="set-effect-copy"><b>${effect.en}</b><em>${effect.cn}</em></span>
      <span class="set-effect-state" data-effect-state>ON</span>
      ${effect.key === 'ao' ? '<span class="sr-only" data-ao-label aria-hidden="true">ENABLED</span>' : ''}
    </button>`;
  }).join('');

  return `
    <div class="settings" data-settings data-settings-scope="${scope}" aria-hidden="true">
      <div class="settings-scrim" data-action="settings-close"></div>
      <div class="settings-card" role="dialog" aria-modal="true" aria-label="System configuration">
        <header class="settings-head">
          <span class="settings-kicker">SYSTEM CONFIG // 系统设置</span>
          <button class="settings-close" type="button" data-action="settings-close" aria-label="关闭系统设置">✕</button>
        </header>
        <div class="settings-body">
          <section class="panel panel--settings">
            <div class="set-row">
              <label class="set-label" for="sens-${scope}">SENSITIVITY <em>灵敏度</em></label>
              <div class="set-control">
                <input id="sens-${scope}" type="range" min="0.25" max="3" step="0.05" value="1" data-set="sensitivity" aria-label="Mouse sensitivity" />
                <span class="set-value" data-value="sensitivity">1.00</span>
              </div>
            </div>
            <div class="set-row">
              <label class="set-label" for="vol-${scope}">MASTER VOLUME <em>音量</em></label>
              <div class="set-control">
                <input id="vol-${scope}" type="range" min="0" max="100" step="1" value="80" data-set="volume" aria-label="Master volume" />
                <span class="set-value" data-value="volume">80</span>
              </div>
            </div>
            <div class="set-row">
              <span class="set-label">RENDER RESOLUTION <em>渲染分辨率</em><span class="set-value" data-value="resolution">100%</span></span>
              <div class="set-quality set-quality--resolution" data-resolution role="group" aria-label="Render resolution">
                ${resolutionButtons}
              </div>
            </div>
            <div class="set-row">
              <span class="set-label">FRAME RATE LIMIT <em>帧率上限</em><span class="set-value" data-value="frameRateLimit">UNLIMITED</span></span>
              <div class="set-quality" style="grid-template-columns: repeat(4, minmax(0, 1fr))" role="group" aria-label="帧率上限 / Frame rate limit">
                ${frameRateLimitButtons}
              </div>
            </div>
            <div class="set-row">
              <span class="set-label">RENDER QUALITY <em>画质</em></span>
              <div class="set-quality" data-quality role="group" aria-label="Render quality">
                <button type="button" data-quality-value="lowest" title="最低特效预算：低采样阴影、低成本 AO/泛光 // Lowest effect budget">LOWEST</button>
                <button type="button" data-quality-value="low" title="低特效预算 // Low effect budget">LOW</button>
                <button type="button" data-quality-value="medium" title="中等特效预算 // Medium effect budget">MED</button>
                <button type="button" data-quality-value="high" title="高特效预算：更多 AO 采样与更高阴影贴图 // High effect budget">HIGH</button>
                <button type="button" data-quality-value="ultra" title="最高特效预算 // Ultra effect budget">ULTRA</button>
              </div>
              <p class="set-hint">QUALITY = EFFECT BUDGET · RESOLUTION STAYS PUT <em>画质只改特效预算，分辨率不变</em></p>
            </div>
            <div class="set-row">
              <label class="set-label" for="antialiasing-${scope}">ANTI-ALIASING <em>抗锯齿</em></label>
              <select class="set-select" id="antialiasing-${scope}" data-antialiasing>
                ${antialiasingOptions}
              </select>
            </div>
            <div class="set-row">
              <span class="set-label">EFFECTS <em>特效开关</em><span class="set-value" data-value="effect-count">${EFFECT_UI.length}/${EFFECT_UI.length}</span></span>
              <div class="set-effects" data-effects role="group" aria-label="Visual effects">
                ${effectButtons}
              </div>
            </div>
            <div class="set-row set-row--grain">
              <label class="set-label" for="grain-${scope}">FILM GRAIN LEVEL <em>颗粒强度</em></label>
              <div class="set-control">
                <input id="grain-${scope}" type="range" min="0" max="200" step="1" value="100" data-set="grain" aria-label="Film grain intensity" title="胶片颗粒强度：100% 为当前画质档默认，200% 加倍 // 0-200% of the active quality tier's default film grain" />
                <span class="set-value" data-value="grain">100</span>
              </div>
            </div>
            <div class="set-row set-row--pad">
              <span class="set-label">CONTROLLER <em>手柄</em></span>
              <span class="set-pad" data-pad-status>NOT DETECTED</span>
            </div>
            <div class="set-row set-row--toggle">
              <span class="set-label">VIBRATION <em>震动反馈</em></span>
              <button type="button" class="set-toggle" data-action="vibrate" aria-pressed="true">
                <span class="toggle-dot"></span><span data-vibrate-label>ENABLED</span>
              </button>
            </div>
            <div class="set-row set-row--toggle">
              <span class="set-label">FRAME COUNTER <em>帧率显示</em></span>
              <button type="button" class="set-toggle" data-action="fps" aria-pressed="true">
                <span class="toggle-dot"></span><span data-fps-label>VISIBLE</span>
              </button>
            </div>
            <div class="set-row set-row--toggle">
              <span class="set-label">FULLSCREEN <em>全屏</em></span>
              <button type="button" class="set-toggle" data-action="fullscreen" aria-pressed="false">
                <span class="toggle-dot"></span><span data-fullscreen-label>OFF</span>
              </button>
            </div>
            <div class="set-row set-row--mute">
              <span class="set-label">AUDIO OUTPUT <em>音频输出</em></span>
              <button type="button" class="set-toggle" data-action="mute" aria-pressed="false">
                <span class="toggle-dot"></span><span data-mute-label>ENABLED</span>
              </button>
            </div>
          </section>
          <section class="panel panel--controls">
            <div class="panel-head"><span class="panel-kicker">CONTROLS</span><em>操作说明</em><span class="panel-corner"></span></div>
            <ul class="controls-list" data-controls-list></ul>
          </section>
        </div>
        <div class="settings-foot"><span>SETTINGS SAVE AUTOMATICALLY</span><em>ESC 关闭 · 设置自动保存</em></div>
      </div>
    </div>
  `;
}

/**
 * Presents every `[data-settings]` overlay: synchronized settings rows, the
 * controller status row, the controls legend and the open/close transition.
 *
 * The core delegates clicks (`[data-action="settings-close"]`, quality buttons,
 * range inputs, …) and calls the `sync*` methods whenever the underlying state
 * changes; this class never binds global listeners.
 */
export class SettingsPanel {
  constructor(ui, shell) {
    this.ui = ui;
    this.shell = shell;
    this.disposed = false;
    /** Every overlay instance in the shell (menu scope + pause scope). */
    this.overlays = qa(shell, '[data-settings]');
    this._open = null;
    this._lastFocus = null;
    this._legendMode = '';
    this.refs = {
      setInputs: qa(shell, '[data-set]'),
      setValues: qa(shell, '[data-value]'),
      antialiasingSelects: qa(shell, '[data-antialiasing]'),
      qualityButtons: qa(shell, '[data-quality-value]'),
      resolutionButtons: qa(shell, '[data-resolution-value]'),
      frameRateLimitButtons: qa(shell, '[data-frame-rate-limit-value]'),
      effectToggles: qa(shell, '[data-effect]'),
      grainInputs: qa(shell, 'input[data-set="grain"]'),
      muteLabels: qa(shell, '[data-mute-label]'),
      muteToggles: qa(shell, '[data-action="mute"]'),
      fpsLabels: qa(shell, '[data-fps-label]'),
      fpsToggles: qa(shell, '[data-action="fps"]'),
      fullscreenLabels: qa(shell, '[data-fullscreen-label]'),
      fullscreenToggles: qa(shell, '[data-action="fullscreen"]'),
      padStatuses: qa(shell, '[data-pad-status]'),
      vibrateLabels: qa(shell, '[data-vibrate-label]'),
      vibrateToggles: qa(shell, '[data-action="vibrate"]'),
      controlsLists: qa(shell, '[data-controls-list]'),
    };
  }

  get isOpen() {
    return !!this._open;
  }

  /** Overlay matching `scope`; undefined falls back to the first instance. */
  _overlayFor(scope) {
    if (!scope) return this.overlays[0] || null;
    return this.overlays.find((overlay) => overlay.dataset.settingsScope === scope) || null;
  }

  /** Open the secondary menu: `is-open` + aria + document-wide state + focus. */
  open(scope) {
    if (this.disposed || !this.ui || this.ui.disposed) return;
    const overlay = this._overlayFor(scope);
    if (!overlay) return;
    if (!this._open) {
      // Remember the trigger so ESC / ✕ returns focus where the user left it.
      const active = typeof document !== 'undefined' ? document.activeElement : null;
      this._lastFocus = active && typeof active.focus === 'function' ? active : null;
    }
    for (const item of this.overlays) {
      const active = item === overlay;
      item.classList.toggle('is-open', active);
      item.setAttribute('aria-hidden', active ? 'false' : 'true');
    }
    this._open = overlay;
    if (this.ui.root) this.ui.root.classList.toggle('is-settings-open', true);
    this._focus(overlay);
  }

  /** Close whichever overlay is open and restore the previously focused node. */
  close() {
    if (this.disposed) return;
    const wasOpen = !!this._open;
    for (const overlay of this.overlays) {
      overlay.classList.remove('is-open');
      overlay.setAttribute('aria-hidden', 'true');
    }
    this._open = null;
    if (this.ui && this.ui.root) this.ui.root.classList.toggle('is-settings-open', false);
    const previous = this._lastFocus;
    this._lastFocus = null;
    if (!wasOpen || !previous || previous.isConnected === false) return;
    try {
      previous.focus({ preventScroll: true });
    } catch (_) {
      try { previous.focus(); } catch (__) { /* element gone — nothing to restore */ }
    }
  }

  /** Move focus into the freshly opened card (its close button). */
  _focus(overlay) {
    const closeButton = q(overlay, '.settings-close');
    if (!closeButton) return;
    try {
      closeButton.focus({ preventScroll: true });
    } catch (_) {
      try { closeButton.focus(); } catch (__) { /* ignore */ }
    }
  }

  /** Mirror `ui.settings` into every settings row (both overlay instances). */
  syncInputs() {
    if (this.disposed || !this.ui) return;
    const { settings } = this.ui;
    for (const select of this.refs.antialiasingSelects) select.value = settings.antialiasing;
    for (const input of this.refs.setInputs) {
      const key = input.dataset.set;
      if (key === 'sensitivity') input.value = String(settings.sensitivity);
      else if (key === 'volume') input.value = String(Math.round(settings.volume * 100));
      else if (key === 'grain') input.value = String(Math.round(settings.grain * 100));
    }
    for (const label of this.refs.setValues) {
      const key = label.dataset.value;
      if (key === 'sensitivity') label.textContent = settings.sensitivity.toFixed(2);
      else if (key === 'volume') label.textContent = String(Math.round(settings.volume * 100));
      else if (key === 'grain') label.textContent = String(Math.round(settings.grain * 100));
    }
    for (const input of this.refs.grainInputs) input.disabled = settings.grainOn === false;
    for (const button of this.refs.qualityButtons) {
      const active = button.dataset.qualityValue === settings.quality;
      button.classList.toggle('is-on', active);
      button.setAttribute('aria-pressed', String(active));
    }
    for (const button of this.refs.resolutionButtons) {
      const active = Math.abs(Number(button.dataset.resolutionValue) - settings.resolution) < 1e-6;
      button.classList.toggle('is-on', active);
      button.setAttribute('aria-pressed', String(active));
    }
    for (const button of this.refs.frameRateLimitButtons) {
      const active = Number(button.dataset.frameRateLimitValue) === settings.frameRateLimit;
      button.classList.toggle('is-on', active);
      button.setAttribute('aria-pressed', String(active));
    }
    const effectStates = new Map();
    for (const toggle of this.refs.effectToggles) {
      const key = toggle.dataset.effect;
      const enabled = settings[key] !== false;
      effectStates.set(key, enabled);
      toggle.classList.toggle('is-on', enabled);
      toggle.classList.toggle('is-off', !enabled);
      toggle.setAttribute('aria-pressed', String(enabled));
      toggle.setAttribute('aria-label', `${toggle.querySelector('b')?.textContent || key} ${enabled ? 'enabled' : 'disabled'}`);
      const state = toggle.querySelector('[data-effect-state]');
      if (state) state.textContent = enabled ? 'ON' : 'OFF';
      const legacy = toggle.querySelector('[data-ao-label]');
      if (legacy) legacy.textContent = enabled ? 'ENABLED' : 'DISABLED';
    }
    for (const label of this.refs.setValues) {
      const key = label.dataset.value;
      if (key === 'resolution') {
        const option = RESOLUTION_OPTIONS.find((item) => Math.abs(item.value - settings.resolution) < 1e-6);
        label.textContent = option ? option.label : `${Math.round(settings.resolution * 100)}%`;
      } else if (key === 'frameRateLimit') {
        label.textContent = settings.frameRateLimit ? `${settings.frameRateLimit} FPS` : 'UNLIMITED';
      } else if (key === 'effect-count') {
        label.textContent = `${Array.from(effectStates.values()).filter(Boolean).length}/${effectStates.size}`;
      }
    }
    for (const label of this.refs.muteLabels) label.textContent = settings.muted ? 'MUTED' : 'ENABLED';
    for (const toggle of this.refs.muteToggles) {
      toggle.classList.toggle('is-muted', settings.muted);
      toggle.setAttribute('aria-pressed', String(settings.muted));
    }
    for (const label of this.refs.fpsLabels) label.textContent = settings.showFps ? 'VISIBLE' : 'HIDDEN';
    for (const toggle of this.refs.fpsToggles) {
      toggle.classList.toggle('is-off', !settings.showFps);
      toggle.setAttribute('aria-pressed', String(settings.showFps));
    }
    for (const label of this.refs.vibrateLabels) label.textContent = settings.vibrate ? 'ENABLED' : 'DISABLED';
    for (const toggle of this.refs.vibrateToggles) {
      toggle.classList.toggle('is-off', !settings.vibrate);
      toggle.setAttribute('aria-pressed', String(settings.vibrate));
    }
    this.syncPadStatus();
  }

  /** Mirror real document fullscreen state into every panel (session-only). */
  syncFullscreen() {
    if (this.disposed) return;
    const supported = document.fullscreenEnabled !== false;
    const active = supported && !!document.fullscreenElement;
    const label = supported ? (active ? 'ON' : 'OFF') : 'N/A';
    const title = supported
      ? (active ? '退出全屏 // Exit fullscreen' : '进入全屏 // Enter fullscreen')
      : '当前浏览器/环境不支持全屏 // Fullscreen unavailable';
    for (const button of this.refs.fullscreenToggles) {
      button.classList.toggle('is-on', active);
      button.classList.toggle('is-idle', !active && supported);
      button.setAttribute('aria-pressed', String(active));
      button.disabled = !supported;
      button.title = title;
    }
    for (const el of this.refs.fullscreenLabels) el.textContent = label;
  }

  /** Mirror the gamepad connection state into every panel (§6.1). */
  syncPadStatus() {
    if (this.disposed || !this.ui) return;
    const pad = this.ui.pad || {};
    const connected = !!pad.connected;
    const label = connected ? `${(pad.kind || 'generic').toUpperCase()} · CONNECTED` : 'NOT DETECTED';
    for (const el of this.refs.padStatuses) {
      if (el.textContent !== label) el.textContent = label;
      el.classList.toggle('is-on', connected);
      el.classList.toggle('is-off', !connected);
      el.title = connected && pad.id ? String(pad.id) : '';
    }
  }

  /** Re-render every `[data-controls-list]`; cheap no-op when the mode is unchanged. */
  renderControlsLegend() {
    if (this.disposed) return;
    const touch = typeof document !== 'undefined' && document.documentElement.classList.contains('is-touch');
    const pad = this.ui.pad || {};
    const mode = touch ? 'touch' : pad.connected ? `pad:${pad.kind || 'generic'}` : 'keyboard';
    if (mode === this._legendMode) return;
    this._legendMode = mode;
    const html = this._controlsMarkup();
    for (const list of this.refs.controlsLists) list.innerHTML = html;
  }

  /** Legend markup for the current mode: touch > gamepad > keyboard. */
  _controlsMarkup() {
    const touch = typeof document !== 'undefined' && document.documentElement.classList.contains('is-touch');
    if (touch) {
      return TOUCH_CONTROLS.map((row) => `
      <li class="ctrl-row ctrl-row--touch">
        <span class="keys"><span class="ctrl-badge" aria-hidden="true">${row.glyph}</span></span>
        <span class="ctrl">${row.en} <em>${row.cn}</em></span>
      </li>`).join('');
    }
    const pad = this.ui.pad || {};
    if (pad.connected) {
      const glyphs = padGlyphsFor(pad.kind);
      return PAD_CONTROLS.map((row) => {
        const keys = glyphs[row.slot] || [];
        return `
      <li class="ctrl-row ctrl-row--pad">
        <span class="keys">${keys.map((key) => `<kbd>${key}</kbd>`).join('')}</span>
        <span class="ctrl">${row.en} <em>${row.cn}</em></span>
      </li>`;
      }).join('');
    }
    return CONTROLS.map((row) => `
      <li>
        <span class="keys">${row.keys.map((key) => `<kbd>${key}</kbd>`).join('')}</span>
        <span class="ctrl">${row.en} <em>${row.cn}</em></span>
      </li>`).join('');
  }

  /** Drop references and make sure no overlay is left open / focus-trapped. */
  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    if (this.ui && this.ui.root) this.ui.root.classList.remove('is-settings-open');
    for (const overlay of this.overlays) {
      overlay.classList.remove('is-open');
      overlay.setAttribute('aria-hidden', 'true');
    }
    this._open = null;
    this._lastFocus = null;
    this.refs = {};
  }
}
