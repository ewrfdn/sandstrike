/**
 * Dev-stage preview adapter for the Nanosuit protagonist (`player-nanosuit`).
 *
 * Implements the standard preview surface consumed by `model-stage.js`:
 *   root, poses, pose, applyPose(name), tick(dt), setWeapon(id), dispose()
 *
 * When pose === 'reload', `tick(dt)` drives a smooth looping 2.4-second reload
 * cycle so the Model Viewer renders live animated magazine swaps & bolt racks!
 */
import { buildNanosuitProtagonist, meta } from './nanosuit.js';

const RELOAD_CYCLE_SECONDS = 2.45;

export function createPlayerPreview({ weaponId = 'vxr7' } = {}) {
  const rig = buildNanosuitProtagonist({ weaponId });
  const poses = [...meta.poses];
  let reloadTimer = 0.72; // starts at an expressive mag-pull frame on first paint

  const applyPose = (name = meta.defaultPose) => {
    const resolved = poses.includes(name) ? name : meta.defaultPose;
    rig.applyPose(resolved);
    if (resolved === 'reload') {
      reloadTimer = 0.72;
      rig.setReloadProgress((reloadTimer % RELOAD_CYCLE_SECONDS) / RELOAD_CYCLE_SECONDS);
    }
    return resolved;
  };

  const tick = (dt) => {
    if (rig.pose !== 'reload') return false;
    reloadTimer = (reloadTimer + Math.max(0, Math.min(dt, 0.1))) % RELOAD_CYCLE_SECONDS;
    rig.setReloadProgress(reloadTimer / RELOAD_CYCLE_SECONDS);
    return true;
  };

  return {
    meta,
    poses,
    get pose() { return rig.pose; },
    get animated() { return rig.pose === 'reload'; },
    root: rig.root,
    rig,
    applyPose,
    tick,
    setReloadProgress: (t) => {
      const clamped = Math.max(0, Math.min(1, Number(t) || 0));
      reloadTimer = clamped * RELOAD_CYCLE_SECONDS;
      rig.setReloadProgress(clamped);
    },
    setWeapon: (id) => rig.setWeapon(id),
    dispose: () => rig.dispose(),
  };
}
