/**
 * SANDSTRIKE // video settings contract.
 *
 * Resolution and visual-effect toggles are deliberately independent from the
 * quality tier. `quality` only selects per-effect budgets (AO sample counts,
 * bloom strength, shadow-map size, particle density, …); these settings decide
 * how many pixels are shaded and which effects run at all.
 *
 * This module is pure data + normalisation so the renderer (`src/main.js`),
 * the post stack (`src/postfx.js`) and the settings UI (`src/ui/`) all agree on
 * the same values and defaults.
 */

/** Render-resolution multipliers, relative to the CSS viewport (1 = 1:1). */
export const RESOLUTION_OPTIONS = Object.freeze([
  { value: 0.5, label: '50%', title: '半分辨率：性能优先 // Half resolution' },
  { value: 0.75, label: '75%', title: '75% 渲染分辨率 // 75% render scale' },
  { value: 1, label: '100%', title: '原生 1:1 渲染 // Native 1:1 render' },
  { value: 1.25, label: '125%', title: '1.25× 超采样 // 1.25× supersampling' },
  { value: 1.5, label: '150%', title: '1.5× 超采样 // 1.5× supersampling' },
  { value: 2, label: '200%', title: '2× 超采样：画质优先 // 2× supersampling' },
]);

export const ANTIALIASING_OPTIONS = Object.freeze([
  { value: 'off', label: '关闭 / OFF', title: '禁用抗锯齿 // No anti-aliasing' },
  { value: 'msaa', label: 'MSAA', title: '多重采样抗锯齿 // Multisample anti-aliasing' },
  { value: 'taa', label: 'TAA', title: '时间抗锯齿 // Temporal anti-aliasing' },
]);

export function normalizeAntialiasing(value) {
  return ANTIALIASING_OPTIONS.some((option) => option.value === value) ? value : null;
}

export const DEFAULT_RESOLUTION = 1;
/** Never shade fewer than this many device pixels per CSS pixel. */
export const RESOLUTION_FLOOR = 0.35;
/** Hard cap so a bad URL/localStorage value cannot allocate an absurd buffer. */
export const RESOLUTION_CEILING = 3;

/** Legacy per-tier DPR caps, kept for migrating old saves and the dev tools. */
export const PIXEL_CAP_DESKTOP = Object.freeze({
  lowest: 0.55,
  low: 0.75,
  medium: 1.0,
  high: 1.65,
  ultra: 2.0,
});

export const PIXEL_CAP_TOUCH = Object.freeze({
  lowest: 0.6,
  low: 0.8,
  medium: 1.0,
  high: 1.25,
  ultra: 1.5,
});

/**
 * Effect toggles. `grainOn` is separate from the numeric `grain` amount so the
 * intensity slider keeps its value while the effect is switched off.
 */
export const EFFECT_KEYS = Object.freeze([
  'shadows',
  'bloom',
  'rays',
  'ao',
  'ssr',
  'ssgi',
  'grainOn',
  'vignette',
  'aberration',
]);

/**
 * Effect defaults that reproduce the legacy quality bundles for players whose
 * save predates the decoupled switches (and for a first boot on a tier).
 */
export const QUALITY_EFFECT_DEFAULTS = Object.freeze({
  lowest: {
    shadows: false, bloom: false, rays: false, ao: false, ssr: false,
    ssgi: false, taa: false, grainOn: true, vignette: true, aberration: true,
  },
  low: {
    shadows: true, bloom: true, rays: false, ao: true, ssr: false,
    ssgi: false, taa: false, grainOn: true, vignette: true, aberration: true,
  },
  medium: {
    shadows: true, bloom: true, rays: true, ao: true, ssr: false,
    ssgi: false, taa: false, grainOn: true, vignette: true, aberration: true,
  },
  high: {
    shadows: true, bloom: true, rays: true, ao: true, ssr: true,
    ssgi: true, taa: true, grainOn: true, vignette: true, aberration: true,
  },
  ultra: {
    shadows: true, bloom: true, rays: true, ao: true, ssr: true,
    ssgi: true, taa: true, grainOn: true, vignette: true, aberration: true,
  },
});

const QUALITY_IDS = Object.freeze(Object.keys(QUALITY_EFFECT_DEFAULTS));

export function normalizeQualityId(quality) {
  return QUALITY_IDS.includes(quality) ? quality : 'high';
}

/** Resolve a requested render scale to the nearest supported option, or null. */
export function normalizeResolution(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return null;
  return RESOLUTION_OPTIONS.some((option) => Math.abs(option.value - number) < 1e-6)
    ? number
    : null;
}

/** Nearest supported option for an arbitrary legacy pixel ratio. */
export function nearestResolution(value, fallback = DEFAULT_RESOLUTION) {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  let best = fallback;
  let bestDelta = Infinity;
  for (const option of RESOLUTION_OPTIONS) {
    const delta = Math.abs(option.value - number);
    if (delta < bestDelta) {
      best = option.value;
      bestDelta = delta;
    }
  }
  return best;
}

/**
 * First-boot render scale for a quality tier. This preserves the old effective
 * pixel ratio on the device as closely as the 50-200% ladder allows, then the
 * player owns it: changing quality afterwards never moves the resolution.
 */
export function defaultResolutionForQuality(quality, { dpr = 1, touch = false } = {}) {
  const id = normalizeQualityId(quality);
  const caps = touch ? PIXEL_CAP_TOUCH : PIXEL_CAP_DESKTOP;
  const devicePixelRatio = Number.isFinite(Number(dpr)) ? Math.max(0.5, Number(dpr)) : 1;
  const legacyEffective = Math.min(devicePixelRatio, caps[id] ?? 1);
  return nearestResolution(legacyEffective);
}

/** Fresh copy of a tier's legacy effect bundle. */
export function defaultEffectsForQuality(quality) {
  return { ...QUALITY_EFFECT_DEFAULTS[normalizeQualityId(quality)] };
}

/**
 * Normalise the persisted video settings into the flat shape the UI/store uses.
 *
 * Legacy saves (no `videoVersion`) migrate to the effect bundle of their saved
 * quality tier. An explicit old `ao: false` / `taa: false` is still honoured;
 * old `true` values are not, because those tiers could not run the effect.
 *
 * @param {object} [stored] persisted settings (may be partial / old)
 * @param {{quality?:string, dpr?:number, touch?:boolean, resolution?:number}} [options]
 */
export function resolveVideoSettings(stored, { quality = 'high', dpr = 1, touch = false, resolution = null } = {}) {
  const saved = stored && typeof stored === 'object' ? stored : {};
  const bootQuality = QUALITY_IDS.includes(quality) ? quality : null;
  const savedQuality = QUALITY_IDS.includes(saved.quality) ? saved.quality : null;
  const qualityId = normalizeQualityId(bootQuality || savedQuality || 'high');
  const defaults = defaultEffectsForQuality(qualityId);
  const legacy = saved.videoVersion !== 2;

  const savedResolution = normalizeResolution(saved.resolution);
  const bootResolution = normalizeResolution(resolution);
  const resolvedResolution = bootResolution
    ?? savedResolution
    ?? defaultResolutionForQuality(qualityId, { dpr, touch });

  const legacyTaa = typeof saved.taa === 'boolean' && (!legacy || saved.taa === false)
    ? saved.taa
    : defaults.taa;
  const antialiasing = normalizeAntialiasing(saved.antialiasing)
    ?? (legacyTaa ? 'taa' : qualityId === 'lowest' ? 'off' : 'msaa');

  const effects = {};
  for (const key of EFFECT_KEYS) {
    if (typeof saved[key] === 'boolean') {
      // Old AO was tier-gated, so only an explicit off survives migration.
      const migrates = legacy && key === 'ao';
      effects[key] = migrates && saved[key] !== false ? defaults[key] : saved[key];
    } else if (key === 'grainOn' && Number(saved.grain) === 0) {
      effects[key] = false;
    } else {
      effects[key] = defaults[key];
    }
  }
  // Vignette / chromatic aberration never existed as saved keys; both default on.
  effects.vignette = typeof saved.vignette === 'boolean' ? saved.vignette : true;
  effects.aberration = typeof saved.aberration === 'boolean' ? saved.aberration : true;

  return {
    resolution: resolvedResolution,
    antialiasing,
    ...effects,
    videoVersion: 2,
  };
}
