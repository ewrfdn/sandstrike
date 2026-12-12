/**
 * SANDSTRIKE // DEV MAP STAGE
 *
 * Framework-free WebGL stage for the dev-tools MAP VIEWER. It owns the renderer,
 * the scene and a free-fly inspection camera, and builds the real shipping world
 * through `createWorld()` (src/world/index.js) — the same builder the game uses,
 * so what the viewer shows is what actually ships. Nothing here is part of the
 * game bundle; only `dev_tools/ui` imports it.
 *
 * LOOK PARITY (the reason this file imports src/render/look.js):
 * building the same world is not enough — the shipping image is
 *   `createWorld()` -> shared material polish -> PostFX (HDR MSAA -> SSAO ->
 *   bloom -> sun shafts -> SandGrade -> ACES output)
 * and the dev stage used to stop after the first step, so the preview was
 * flat/ungraded (no bloom, no sun shafts, no contact shadows, different exposure).
 * The stage now constructs the renderer and the post stack through the shared
 * look module, so game and dev tools render through one definition. The previous
 * ungraded path is still available as `setLookMode('raw')` (see MapViewer /
 * MapEditor look toggles, `?look=raw`).
 *
 * The React panel (components/MapViewer.jsx) drives the controller returned by
 * `createMapStage()`; this module makes no assumptions beyond a canvas element,
 * so a plain probe page can drive it too.
 *
 * Usage:
 *   const stage = createMapStage({ canvas, quality: 'medium', onProgress, onFrame, onError });
 *   const summary = await stage.loadMap('outpost-07');
 *   stage.setActive(true);
 *   // ...
 *   stage.dispose();
 *
 * Controls (while active): drag = look, WASD = fly, Q/E = down/up, Shift = boost
 * x4, arrows = look, wheel = base speed, R = reset to the map spawn.
 *
 * Automation API: the MapViewer exposes the controller as `window.__mapStage`
 * (used by `.scratch/map-viewer-probe/*` and future scripts/*-probe.mjs).
 */
import * as THREE from 'three';
import { CONFIG } from '../../../../src/config/game.js';
import { QUALITY_SETTINGS } from '../../../../src/world/shared/quality.js';
import { createWorld, listMaps, DEFAULT_MAP_ID } from '../../../../src/world/index.js';
import {
  LOOK,
  basePixelRatio,
  configureRendererLook,
  createGameLook,
  describeLook,
  polishSceneForGameLook,
} from '../../../../src/render/look.js';

// ---------------------------------------------------------------------------
// Tuning
// ---------------------------------------------------------------------------
/** Neutral clear colour behind the world while it builds / when nothing is loaded. */
const BG_COLOR = 0x080a0d;
/** Longest frame delta the camera/world update accepts (tab wake-ups, hitches). */
const MAX_DT = 0.1;
/** Mouse/touch look sensitivity (radians per pixel). */
const LOOK_SENSITIVITY = 0.0028;
/** Arrow-key look speed (radians per second). */
const ARROW_YAW_SPEED = 1.7;
const ARROW_PITCH_SPEED = 1.1;
/** Vertical look clamp; mirrors the player camera limit from CONFIG. */
const MAX_PITCH = CONFIG.player.maxPitch;
/** Free-fly base speed range (m/s) and the default the slider starts at. */
const MIN_SPEED = 0.5;
const MAX_SPEED = 80;
const DEFAULT_SPEED = 12;
/** Shift boost multiplier. */
const BOOST_MULTIPLIER = 4;
/** onFrame cadence: ~5 Hz, enough for a status HUD without re-rendering React 60x/s. */
const FRAME_REPORT_INTERVAL = 200;
/**
 * Overview bloom assist (dev-tools only). The shipping bloom is tuned for the
 * 1.7 m player camera: from a 70 m bird's-eye overview the island's thousands of
 * sub-pixel foliage/specular highlights all fall inside the bloom radius at once
 * and the plan view saturates to white, hiding the layout. Rather than change the
 * shipping look, the stage fades the bloom strength out with camera *altitude*:
 * at or below BLOOM_ALTITUDE_FADE.start the strength is exactly the game's (eye
 * level previews stay pixel-faithful), and it reaches 0 at BLOOM_ALTITUDE_FADE.end
 * — which only the big island overview (≈70 m) reaches; the 66 m outpost overview
 * (≈33 m) keeps its full bloom.
 */
const BLOOM_ALTITUDE_FADE = Object.freeze({ start: 45, end: 68 });

/** Keyboard codes the free-fly camera consumes (everything else is left to the app). */
const CONTROL_CODES = new Set([
  'KeyW',
  'KeyA',
  'KeyS',
  'KeyD',
  'KeyQ',
  'KeyE',
  'ShiftLeft',
  'ShiftRight',
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
]);

const QUALITY_IDS = Object.keys(QUALITY_SETTINGS);

/**
 * `?look=game|raw` — GAME (the shipping post stack) is the default; RAW keeps the
 * pre-look dev behaviour (ungraded direct render) for pipeline debugging.
 * @param {string} [search] defaults to the current `window.location.search`
 * @returns {'game'|'raw'}
 */
export function resolveInitialLookMode(search = typeof window !== 'undefined' ? window.location.search : '') {
  try {
    return new URLSearchParams(search).get('look') === 'raw' ? 'raw' : 'game';
  } catch (error) {
    return 'game';
  }
}

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const clamp01 = (value) => clamp(value, 0, 1);
/** Compact JSON-safe number for the state snapshot (avoids 0.30000000000004 noise). */
const round = (value, digits = 3) => {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
};
const finite = (value, fallback) => (typeof value === 'number' && Number.isFinite(value) ? value : fallback);

/** True when the event target is a text field (typing must never fly the camera). */
function isTypingTarget(target) {
  if (!target || typeof target !== 'object') return false;
  const tag = target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  return target.isContentEditable === true;
}

/**
 * Create the map stage (synchronous — the expensive world build runs in loadMap).
 *
 * @param {object} options
 * @param {HTMLCanvasElement} options.canvas canvas the renderer draws into
 * @param {string} [options.quality] one of src/world/shared/quality.js ids (default 'high')
 * @param {object} [options.worldOptions] extra options forwarded to `createWorld()`
 *        (the map editor passes `{ skipPlacements: true }`); never stored.
 * @param {{onPointerDown?:Function,onPointerMove?:Function,onPointerUp?:Function,onDeactivate?:Function}|null} [options.interaction]
 *        Optional gesture hooks for embedders (the map editor). `onPointerDown`
 *        returning `true` swallows the gesture before the free-fly camera starts;
 *        move/up are always forwarded to the hooks first. Omit the whole object
 *        to keep the viewer behaviour byte-for-byte identical.
 * @param {{distanceFactor?:number, pitch?:number, maxDistance?:number}|null} [options.overview]
 *        Optional "map overview" camera preset used on load and by R / resetCamera():
 *        a 45° top-down view from behind the map centre, framed from `world.mapBounds`.
 *        The map editor passes this so it opens on a tilted overview; the viewer omits
 *        it and keeps spawning at the player's eyes.
 * @param {(progress:number, label:string)=>void} [options.onProgress] world build progress 0..1
 * @param {(state:object)=>void} [options.onFrame] throttled (~5 Hz) camera/render stats
 * @param {(error:Error)=>void} [options.onError] world build / render loop failures
 * @returns {object} stage controller (see the object at the bottom of this file)
 */
export function createMapStage({
  canvas,
  quality = 'high',
  worldOptions = null,
  interaction = null,
  overview = null,
  onProgress,
  onFrame,
  onError,
} = {}) {
  if (!canvas || typeof canvas.getContext !== 'function') {
    throw new Error('[map-stage] createMapStage requires a <canvas> element');
  }

  // -------------------------------------------------------------------------
  // Renderer / scene / camera — explicitly the SAME display chain as src/main.js
  // (see src/render/look.js): renderer flags, ACES/sRGB, exposure, shadow type,
  // per-tier pixel-ratio caps and the post stack (bloom / rays / SSAO / grade).
  // Anything the game adds to its image belongs in that shared module, so this
  // stage cannot drift back into a flat, ungraded preview.
  // -------------------------------------------------------------------------
  let stageQuality = QUALITY_IDS.includes(quality) ? quality : 'high';
  const renderer = new THREE.WebGLRenderer({ canvas, ...LOOK.rendererOptions });
  configureRendererLook(renderer, { quality: stageQuality });
  renderer.setPixelRatio(basePixelRatio(stageQuality));
  // The GAME LOOK chain draws several passes per frame; reset the counters once
  // per frame instead (see renderOnce) so the HUD reports the whole frame.
  renderer.info.autoReset = false;

  canvas.style.display = 'block';
  canvas.style.width = '100%';
  canvas.style.height = '100%';
  canvas.style.cursor = 'grab';
  canvas.style.touchAction = 'none';

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(BG_COLOR);

  const camera = new THREE.PerspectiveCamera(CONFIG.renderer.fov, 1, CONFIG.renderer.near, CONFIG.renderer.far);
  camera.rotation.order = 'YXZ';
  camera.position.set(0, CONFIG.player.eyeHeight, 0);

  // -------------------------------------------------------------------------
  // Stage state
  // -------------------------------------------------------------------------
  let disposed = false;
  let active = false;
  let world = null;
  let ready = false;
  let loading = false;
  let mapId = null;
  let mapName = null;
  let style = null;

  /**
   * How the scene is imaged:
   *   'game' — through `src/render/look.js` (bloom, sun shafts, SSAO, SandGrade,
   *            ACES) exactly like the shipping game;
   *   'raw'  — plain `renderer.render()`, no post stack (pre-look dev behaviour,
   *            useful to inspect ungraded geometry / diagnose the pipeline).
   */
  let lookMode = 'game';
  /** Live PostFX instance while the GAME look is active (null in RAW / before a world). */
  let look = null;
  /** Shipping bloom strength of the live post stack (null until first measured). */
  let bloomBaseStrength = null;

  let yaw = 0;
  let pitch = 0;
  let baseSpeed = DEFAULT_SPEED;
  let fps = 0;
  let elapsed = 0;

  let rafId = 0;
  let lastFrameTime = 0;
  let lastReportTime = 0;

  let dragging = false;
  let dragPointerId = null;
  let lastPointerX = 0;
  let lastPointerY = 0;

  let worldUpdateFailed = false;
  let renderFailed = false;

  /** Calls are serialised: createWorld() builds into the shared scene, so two */
  /** concurrent builds would stomp each other. */
  let loadChain = Promise.resolve();

  const keys = new Set();
  /** Scratch vectors reused by the movement integrator (no per-frame garbage). */
  const moveVector = new THREE.Vector3();

  let maps = [];
  try {
    maps = listMaps();
  } catch (error) {
    console.warn('[map-stage] map registry unavailable', error);
  }
  const manifestById = new Map(maps.map((entry) => [entry.id, entry]));

  // -------------------------------------------------------------------------
  // Callbacks — a UI exception must never break the render loop.
  // -------------------------------------------------------------------------
  function reportProgress(progress, label) {
    if (disposed || typeof onProgress !== 'function') return;
    try {
      onProgress(clamp01(progress), typeof label === 'string' ? label : '');
    } catch (error) {
      /* the viewer's progress UI must never break world generation */
    }
  }

  function reportError(error) {
    if (disposed || typeof onError !== 'function') return;
    try {
      onError(error instanceof Error ? error : new Error(String(error)));
    } catch (callbackError) {
      /* ignore */
    }
  }

  /**
   * Forward an embedder gesture hook (map editor). Returns true when the hook
   * consumed the event (pointer down: do not start camera look). A hook that
   * throws is disabled for the rest of the frame instead of breaking input.
   * @returns {boolean}
   */
  function callInteraction(name, event) {
    if (!interaction || typeof interaction[name] !== 'function') return false;
    try {
      return interaction[name](event) === true;
    } catch (error) {
      console.warn(`[map-stage] interaction.${name} failed`, error);
      return false;
    }
  }

  // -------------------------------------------------------------------------
  // Camera helpers
  // -------------------------------------------------------------------------
  function applyCameraRotation() {
    camera.rotation.set(pitch, yaw, 0);
  }

  /** Point the free-fly camera at the current world spawn (player eye height). */
  function resetCamera() {
    // Map editor: open (and R-reset) on a 45° overview framed from the map bounds.
    // Camera sits `d` behind the centre on +Z and `d` above it → looking at the
    // centre is exactly 45° down, with the whole playable footprint in frame.
    if (overview && world) {
      const bounds = world.mapBounds || { minX: -33, maxX: 33, minZ: -33, maxZ: 33 };
      const minX = finite(bounds.minX, -33);
      const maxX = finite(bounds.maxX, 33);
      const minZ = finite(bounds.minZ, -33);
      const maxZ = finite(bounds.maxZ, 33);
      const centerX = (minX + maxX) / 2;
      const centerZ = (minZ + maxZ) / 2;
      const span = Math.max(Math.abs(maxX - minX), Math.abs(maxZ - minZ), 24);
      const factor = finite(overview.distanceFactor, 0.5);
      const maxDistance = finite(overview.maxDistance, 160);
      const distance = clamp(span * factor, 14, maxDistance);
      let ground = 0;
      if (typeof world.groundHeight === 'function') {
        const height = world.groundHeight(centerX, centerZ);
        if (Number.isFinite(height)) ground = height;
      }
      camera.position.set(centerX, ground + distance, centerZ + distance);
      yaw = 0;
      pitch = finite(overview.pitch, -Math.PI / 4);
      applyCameraRotation();
      return;
    }
    const spawn = (world && world.playerSpawn) || { x: 0, y: 0, z: 0, yaw: 0 };
    camera.position.set(
      finite(spawn.x, 0),
      finite(spawn.y, 0) + CONFIG.player.eyeHeight,
      finite(spawn.z, 0)
    );
    yaw = finite(spawn.yaw, 0);
    pitch = 0;
    applyCameraRotation();
  }

  // -------------------------------------------------------------------------
  // Input — pointer drag, keyboard, wheel. Bound only while active.
  // -------------------------------------------------------------------------
  function onKeyDown(event) {
    if (!active || disposed) return;
    if (isTypingTarget(event.target)) return;
    const code = event.code || '';
    if (code === 'KeyR') {
      // Reset is an action, not a held key.
      if (!event.repeat) resetCamera();
      event.preventDefault?.();
      return;
    }
    if (!CONTROL_CODES.has(code)) return;
    keys.add(code);
    // Stop arrows / WASD from scrolling the surrounding dev-tools page.
    event.preventDefault?.();
  }

  function onKeyUp(event) {
    const code = event.code || '';
    if (!code) return;
    keys.delete(code);
  }

  function onWindowBlur() {
    keys.clear();
    endDrag();
  }

  function onPointerDown(event) {
    if (!active || disposed) return;
    // The embedder gets the first look at the gesture; `true` means "mine"
    // (e.g. the map editor starting a placement drag) and the camera stays put.
    if (callInteraction('onPointerDown', event)) {
      event.preventDefault?.();
      return;
    }
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    dragging = true;
    dragPointerId = event.pointerId;
    lastPointerX = event.clientX;
    lastPointerY = event.clientY;
    try {
      canvas.setPointerCapture?.(event.pointerId);
    } catch (error) {
      /* pointer capture is best effort (old browsers) */
    }
    canvas.style.cursor = 'grabbing';
    event.preventDefault?.();
  }

  function onPointerMove(event) {
    if (!active || disposed) return;
    if (callInteraction('onPointerMove', event)) {
      event.preventDefault?.();
      return;
    }
    if (!dragging) return;
    const dx = event.clientX - lastPointerX;
    const dy = event.clientY - lastPointerY;
    lastPointerX = event.clientX;
    lastPointerY = event.clientY;
    if (dx === 0 && dy === 0) return;
    yaw -= dx * LOOK_SENSITIVITY;
    pitch = clamp(pitch - dy * LOOK_SENSITIVITY, -MAX_PITCH, MAX_PITCH);
    applyCameraRotation();
    event.preventDefault?.();
  }

  function endDrag() {
    if (!dragging) return;
    dragging = false;
    if (dragPointerId !== null) {
      try {
        if (canvas.hasPointerCapture?.(dragPointerId)) canvas.releasePointerCapture(dragPointerId);
      } catch (error) {
        /* best effort */
      }
    }
    dragPointerId = null;
    canvas.style.cursor = 'grab';
  }

  function onPointerUp(event) {
    if (event && typeof event.pointerId === 'number' && dragPointerId !== null && event.pointerId !== dragPointerId) {
      // Let the embedder clear its own gesture even for a foreign pointer id.
      callInteraction('onPointerUp', event);
      return;
    }
    // Move/up always reach the embedder first (spec §5.4); the camera drag (if
    // any) still ends afterwards so a swallowed gesture cannot wedge the view.
    callInteraction('onPointerUp', event);
    endDrag();
  }

  function onWheel(event) {
    if (!active || disposed) return;
    event.preventDefault();
    // Wheel up = faster; exponential so each notch feels the same at any speed.
    setSpeed(baseSpeed * Math.exp(-event.deltaY * 0.0015));
  }

  function clearInput() {
    keys.clear();
    endDrag();
    // Tell the embedder to abort any in-flight gesture (stage deactivate / blur).
    if (interaction && typeof interaction.onDeactivate === 'function') {
      try {
        interaction.onDeactivate();
      } catch (error) {
        console.warn('[map-stage] interaction.onDeactivate failed', error);
      }
    }
  }

  // -------------------------------------------------------------------------
  // GAME LOOK pipeline (shared with src/main.js through src/render/look.js)
  // -------------------------------------------------------------------------
  /** Canvas CSS size, the size both the renderer and the composer draw at. */
  function viewportSize() {
    return {
      width: Math.max(1, Math.round(canvas.clientWidth || canvas.width || 1)),
      height: Math.max(1, Math.round(canvas.clientHeight || canvas.height || 1)),
    };
  }

  /** Throw the post stack away (map swap / RAW mode / dispose). */
  function disposeLook() {
    if (!look) return;
    try {
      look.dispose();
    } catch (error) {
      console.warn('[map-stage] GAME LOOK dispose failed', error);
    }
    look = null;
    bloomBaseStrength = null;
  }

  /** Metres between the fly camera and the walkable ground below it. */
  function cameraAltitude() {
    const ground = world && typeof world.groundHeight === 'function'
      ? world.groundHeight(camera.position.x, camera.position.z)
      : 0;
    return camera.position.y - (Number.isFinite(ground) ? ground : 0);
  }

  /**
   * Overview bloom assist (dev-tools only, see BLOOM_ALTITUDE_FADE): the shipping
   * bloom strength is kept verbatim at eye level and faded out by overview
   * altitude, so the plan view stays readable without touching the game look.
   */
  function applyOverviewBloomAssist() {
    if (!look || !look.bloom) return;
    if (bloomBaseStrength === null) bloomBaseStrength = look.bloom.strength;
    const span = BLOOM_ALTITUDE_FADE.end - BLOOM_ALTITUDE_FADE.start;
    const fade = 1 - clamp((cameraAltitude() - BLOOM_ALTITUDE_FADE.start) / span, 0, 1);
    look.bloom.strength = bloomBaseStrength * fade;
  }

  /**
   * Ensure the post stack matches `lookMode` + the built world. `createGameLook()`
   * resolves the scene's sun on its first update, so it must run after
   * `createWorld()`; before that (and in RAW mode) this is a no-op.
   */
  function syncLook() {
    if (disposed) return null;
    if (lookMode !== 'game' || !world) {
      disposeLook();
      return null;
    }
    if (look) return look;
    try {
      look = createGameLook(renderer, scene, camera, { quality: stageQuality, mapStyle: style });
      const { width, height } = viewportSize();
      look.setSize(width, height);
    } catch (error) {
      // A broken post stack must never kill the editor: fall back to RAW rendering.
      console.warn('[map-stage] GAME LOOK unavailable — rendering RAW instead', error);
      disposeLook();
    }
    return look;
  }

  // -------------------------------------------------------------------------
  // Resize — canvas client size drives the drawing buffer / camera aspect.
  // -------------------------------------------------------------------------
  function resize() {
    if (disposed) return;
    const { width, height } = viewportSize();
    // Same per-tier cap the game uses (src/render/look.js), not a dev-only guess.
    const pixelRatio = basePixelRatio(stageQuality);
    if (renderer.getPixelRatio() !== pixelRatio) renderer.setPixelRatio(pixelRatio);
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    // Post-processing targets are sized in CSS pixels (the composer applies the
    // renderer's pixel ratio itself).
    look?.setSize(width, height);
    // The RAF loop owns repainting while active; a hidden / inactive canvas
    // still needs one frame after a resize or it shows a stale (cleared) buffer.
    if (!active) renderOnce();
  }

  const resizeObserver = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => resize()) : null;
  if (resizeObserver) resizeObserver.observe(canvas);

  // -------------------------------------------------------------------------
  // Render loop
  // -------------------------------------------------------------------------
  function updateCamera(dt) {
    // Keyboard look (arrows) — pointer look is applied directly in onPointerMove.
    const turn = (keys.has('ArrowLeft') ? 1 : 0) - (keys.has('ArrowRight') ? 1 : 0);
    const tilt = (keys.has('ArrowUp') ? 1 : 0) - (keys.has('ArrowDown') ? 1 : 0);
    if (turn !== 0 || tilt !== 0) {
      yaw += turn * ARROW_YAW_SPEED * dt;
      pitch = clamp(pitch + tilt * ARROW_PITCH_SPEED * dt, -MAX_PITCH, MAX_PITCH);
    }

    // WASD / QE movement — full 3D fly direction (the camera keeps its pitch).
    const forward = (keys.has('KeyW') ? 1 : 0) - (keys.has('KeyS') ? 1 : 0);
    const strafe = (keys.has('KeyD') ? 1 : 0) - (keys.has('KeyA') ? 1 : 0);
    const lift = (keys.has('KeyE') ? 1 : 0) - (keys.has('KeyQ') ? 1 : 0);
    if (forward !== 0 || strafe !== 0 || lift !== 0) {
      const cosPitch = Math.cos(pitch);
      // forward = (-sinYaw*cosPitch, sinPitch, -cosYaw*cosPitch); right = (cosYaw, 0, -sinYaw)
      moveVector.set(
        -Math.sin(yaw) * cosPitch * forward + Math.cos(yaw) * strafe,
        Math.sin(pitch) * forward + lift,
        -Math.cos(yaw) * cosPitch * forward - Math.sin(yaw) * strafe
      );
      if (moveVector.lengthSq() > 0) {
        moveVector.normalize();
        const boost = keys.has('ShiftLeft') || keys.has('ShiftRight') ? BOOST_MULTIPLIER : 1;
        camera.position.addScaledVector(moveVector, baseSpeed * boost * dt);
      }
    }

    applyCameraRotation();
  }

  function renderOnce(dt = 1 / 60) {
    if (disposed) return;
    // Whole-frame stats: the composer issues several render calls per frame.
    renderer.info.reset();
    try {
      if (look) {
        applyOverviewBloomAssist();
        look.render(dt);
      } else {
        renderer.render(scene, camera);
      }
    } catch (error) {
      if (!renderFailed) {
        renderFailed = true;
        console.error('[map-stage] render failed', error);
      }
    }
  }

  function tick(now) {
    if (disposed || !active) {
      rafId = 0;
      return;
    }
    rafId = requestAnimationFrame(tick);

    const rawDt = (now - lastFrameTime) / 1000;
    lastFrameTime = now;
    // Clamp dt so a backgrounded tab / debugger pause cannot teleport the camera.
    const dt = clamp(rawDt, 0, MAX_DT);
    elapsed += dt;

    updateCamera(dt);

    if (world) {
      try {
        // Pass the free-fly camera: the P1 grass field and the P2 tree LOD manager
        // re-bucket their instances from it every frame (`world.update(dt, time, camera)`).
        // Without it the island jungle trees stay at instance count 0 (invisible) in the
        // viewer / map editor, which also made them unpickable in the v2 editor.
        world.update(dt, elapsed, camera);
      } catch (error) {
        if (!worldUpdateFailed) {
          worldUpdateFailed = true;
          console.error('[map-stage] world.update failed — the render loop keeps going', error);
          reportError(error);
        }
      }
    }

    renderOnce(dt);

    if (dt > 0) {
      const instant = 1 / dt;
      fps = fps > 0 ? fps * 0.85 + instant * 0.15 : instant;
    }

    // Throttled UI stats: ~5 Hz is enough for the HUD and keeps React cheap.
    if (now - lastReportTime >= FRAME_REPORT_INTERVAL) {
      lastReportTime = now;
      if (typeof onFrame === 'function') {
        try {
          onFrame(state());
        } catch (error) {
          /* HUD callbacks must never break the loop */
        }
      }
    }
  }

  function startLoop() {
    if (rafId || disposed || !active) return;
    lastFrameTime = performance.now();
    lastReportTime = 0; // push a fresh state snapshot on the next frame
    fps = 0;
    rafId = requestAnimationFrame(tick);
  }

  function stopLoop() {
    if (rafId) cancelAnimationFrame(rafId);
    rafId = 0;
  }

  // -------------------------------------------------------------------------
  // World lifecycle
  // -------------------------------------------------------------------------
  async function buildMap(requestedMapId, { keepCamera = false } = {}) {
    if (disposed) throw new Error('[map-stage] stage disposed');
    const wanted = typeof requestedMapId === 'string' && requestedMapId.trim() ? requestedMapId.trim() : DEFAULT_MAP_ID;

    loading = true;
    ready = false;
    mapId = null;
    mapName = null;
    style = null;

    // Tear the previous map down before the next build touches the scene.
    // The post stack references the old scene objects (sun, sky RT) — drop it first.
    disposeLook();
    if (world) {
      try {
        world.dispose();
      } catch (error) {
        console.warn('[map-stage] world.dispose() failed — continuing with map swap', error);
      }
      world = null;
    }
    worldUpdateFailed = false;
    renderFailed = false;
    // disposeWorld() clears environment/fog but leaves scene.background behind;
    // reset all three so a second map load starts from the same clean scene as
    // the first one (and so the loading view is a neutral dev-tools black).
    scene.background = new THREE.Color(BG_COLOR);
    scene.fog = null;
    scene.environment = null;
    reportProgress(0, 'PREPARING MAP');

    let nextWorld;
    try {
      nextWorld = await createWorld(scene, renderer, {
        // `worldOptions` lets the map editor boot the world without placements so
        // it can build editable per-placement groups itself (spec §5.2).
        ...(worldOptions && typeof worldOptions === 'object' ? worldOptions : {}),
        quality: stageQuality,
        mapId: wanted,
        onProgress: (progress, label) => reportProgress(progress, label),
      });
    } catch (error) {
      loading = false;
      if (disposed) throw error;
      console.error('[map-stage] failed to build map', wanted, error);
      reportError(error);
      throw error;
    }

    // The component may have been unmounted while the build was in flight.
    if (disposed) {
      try {
        nextWorld.dispose();
      } catch (error) {
        /* ignore */
      }
      throw new Error('[map-stage] stage disposed during map build');
    }

    world = nextWorld;
    mapId = typeof nextWorld.mapId === 'string' ? nextWorld.mapId : wanted;
    mapName = typeof nextWorld.mapName === 'string' ? nextWorld.mapName : mapId;
    style = typeof nextWorld.style === 'string' ? nextWorld.style : 'outpost';
    // Same post-build polish the shipping game applies, then the post stack (its
    // sun-shaft pass resolves the scene's sun, which now exists).
    polishSceneForGameLook(scene);
    syncLook();
    ready = true;
    loading = false;
    if (!keepCamera) resetCamera();
    reportProgress(1, 'MAP READY');
    if (!active) renderOnce();

    const manifest = manifestById.get(mapId) || {};
    return {
      id: mapId,
      name: mapName,
      subtitle: typeof manifest.subtitle === 'string' ? manifest.subtitle : '',
      style,
      format: typeof manifest.format === 'string' ? manifest.format : '',
    };
  }

  /**
   * Load / reload a map. Serialised: a request made while another build is in
   * flight runs after it (the component disables the map list meanwhile).
   *
   * @param {string} nextMapId registered map id (unknown ids fall back to the default)
   * @param {{keepCamera?: boolean}} [options] keep the current camera pose instead of
   *        snapping to the new map's spawn
   * @returns {Promise<{id:string,name:string,subtitle:string,style:string,format:string}>}
   */
  function loadMap(nextMapId, options = {}) {
    if (disposed) return Promise.reject(new Error('[map-stage] stage disposed'));
    const run = () => buildMap(nextMapId, options);
    loadChain = loadChain.then(run, run);
    return loadChain;
  }

  // -------------------------------------------------------------------------
  // Public controls
  // -------------------------------------------------------------------------
  /**
   * Start / stop the RAF loop + input handling. The scene and camera survive a
   * stop, so switching dev-tools tabs is instant when the map viewer comes back.
   * @param {boolean} next
   */
  function setActive(next) {
    const wantedActive = Boolean(next);
    if (wantedActive === active) {
      if (wantedActive) startLoop();
      return;
    }
    active = wantedActive;
    if (active) {
      startLoop();
    } else {
      stopLoop();
      clearInput();
    }
  }

  /**
   * Set the free-fly base speed (wheel and the React slider both land here).
   * @param {number} value m/s, clamped to MIN_SPEED..MAX_SPEED
   * @returns {number} the applied speed
   */
  function setSpeed(value) {
    const numeric = Number(value);
    if (Number.isFinite(numeric)) baseSpeed = clamp(numeric, MIN_SPEED, MAX_SPEED);
    return baseSpeed;
  }

  /**
   * Live quality switch: same shadow budget, colour pipeline, pixel-ratio cap and
   * post-processing tier the game applies (`applyQuality` in src/main.js).
   * @param {string} value quality id
   */
  function setQuality(value) {
    if (!QUALITY_IDS.includes(value)) return stageQuality;
    stageQuality = value;
    configureRendererLook(renderer, { quality: value });
    look?.setQuality(value);
    // setQuality rebuilds the composer: re-measure the new tier's bloom strength.
    bloomBaseStrength = null;
    if (world && typeof world.setQuality === 'function') {
      try {
        world.setQuality(value);
      } catch (error) {
        console.warn('[map-stage] world.setQuality failed', error);
      }
    }
    // The tier owns the pixel-ratio cap, so the drawing buffer size changes too.
    resize();
    return stageQuality;
  }

  /**
   * Switch how the scene is imaged.
   *   'game' — the shipping post stack (bloom / sun shafts / SSAO / grade / ACES)
   *   'raw'  — plain renderer.render(), for debugging geometry and the pipeline
   * @param {'game'|'raw'} mode
   * @returns {'game'|'raw'} the applied mode
   */
  function setLookMode(mode) {
    const next = mode === 'raw' ? 'raw' : 'game';
    if (next === lookMode) return lookMode;
    lookMode = next;
    syncLook();
    if (!active) renderOnce();
    return lookMode;
  }

  // -------------------------------------------------------------------------
  // State snapshot (HUD / automation probes)
  // -------------------------------------------------------------------------
  /** @returns {object} live stats: camera + map identity + renderer counters */
  function state() {
    const position = camera.position;
    return {
      ready,
      mapId,
      mapName,
      style,
      position: [round(position.x), round(position.y), round(position.z)],
      yaw: round(yaw, 4),
      pitch: round(pitch, 4),
      speed: round(baseSpeed, 2),
      fps: Math.round(fps),
      calls: renderer.info.render.calls,
      triangles: renderer.info.render.triangles,
      textures: renderer.info.memory.textures,
      // Extras for probes / debugging (the HUD only uses the fields above).
      active,
      loading,
      /** 'game' = shipping post stack, 'raw' = ungraded direct render. */
      look: lookMode,
      /** True while the game-look post stack is actually alive. */
      postfx: !!look,
      /** Live bloom strength (shipping value at eye level, damped over the overview). */
      bloom: look?.bloom ? round(look.bloom.strength, 3) : null,
      /** Live display chain (exposure / tone mapping / shadows / pixel ratio). */
      lookInfo: describeLook(renderer),
    };
  }

  // -------------------------------------------------------------------------
  // Teardown
  // -------------------------------------------------------------------------
  function dispose() {
    if (disposed) return;
    disposed = true;
    active = false;
    stopLoop();
    clearInput();

    canvas.removeEventListener('pointerdown', onPointerDown);
    canvas.removeEventListener('pointermove', onPointerMove);
    canvas.removeEventListener('pointerup', onPointerUp);
    canvas.removeEventListener('pointercancel', onPointerUp);
    canvas.removeEventListener('lostpointercapture', onPointerUp);
    canvas.removeEventListener('wheel', onWheel);
    window.removeEventListener('keydown', onKeyDown);
    window.removeEventListener('keyup', onKeyUp);
    window.removeEventListener('blur', onWindowBlur);
    window.removeEventListener('resize', resize);
    if (resizeObserver) resizeObserver.disconnect();

    // Post stack first: it references scene objects the world teardown removes.
    disposeLook();
    if (world) {
      try {
        world.dispose();
      } catch (error) {
        console.warn('[map-stage] world.dispose() failed', error);
      }
      world = null;
    }
    ready = false;
    scene.environment = null;
    scene.fog = null;
    scene.background = null;

    // Release GL programs / buffers. The context itself is left alive on the
    // canvas so a React StrictMode remount can reuse the same <canvas> node —
    // forceContextLoss() would poison it for the second mount.
    try {
      renderer.dispose();
    } catch (error) {
      console.warn('[map-stage] renderer.dispose() failed', error);
    }
    canvas.style.cursor = 'grab';
  }

  // -------------------------------------------------------------------------
  // Event wiring
  // -------------------------------------------------------------------------
  canvas.addEventListener('pointerdown', onPointerDown);
  canvas.addEventListener('pointermove', onPointerMove);
  canvas.addEventListener('pointerup', onPointerUp);
  canvas.addEventListener('pointercancel', onPointerUp);
  canvas.addEventListener('lostpointercapture', onPointerUp);
  canvas.addEventListener('wheel', onWheel, { passive: false });
  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', onKeyUp);
  window.addEventListener('blur', onWindowBlur);
  window.addEventListener('resize', resize);

  resize();

  // -------------------------------------------------------------------------
  // Controller
  // -------------------------------------------------------------------------
  return {
    /** Manifest summaries from src/world/data (id / name / subtitle / format / parts). */
    maps,
    /** Map ids accepted by loadMap() (unknown ids fall back to DEFAULT_MAP_ID). */
    defaultMapId: DEFAULT_MAP_ID,
    state,
    loadMap,
    setActive,
    resize,
    setSpeed,
    setQuality,
    /** 'game' (shipping post stack) | 'raw' (ungraded direct render). */
    setLookMode,
    getLookMode: () => lookMode,
    resetCamera,
    dispose,
    debug: {
      get camera() {
        return camera;
      },
      get scene() {
        return scene;
      },
      get renderer() {
        return renderer;
      },
      get world() {
        return world;
      },
      /** Live PostFX instance (null in RAW mode) — QA probes read the pass list. */
      get look() {
        return look;
      },
      /** The display chain the stage is currently rendering with. */
      get lookInfo() {
        return describeLook(renderer);
      },
    },
  };
}
