/**
 * Deterministic camera-shake offset for the `shake` transition.
 *
 * progress: 0..1 across the whole transition window (the cut sits at 0.5).
 * Returns x/y in units of `magnitude` (the caller multiplies by pixels,
 * e.g. 0.035 * W). Envelope peaks at the cut, oscillation decays to zero at
 * both ends so consecutive segments join without jumps.
 *
 * The export ffmpeg filter rebuilds this exact closed form with t, so
 * preview and export shake identically by construction.
 */
export function cameraShakeOffset(progress: number): { x: number; y: number } {
  const p = Math.min(1, Math.max(0, progress));
  const env = Math.sin(p * Math.PI);
  return {
    x: env * Math.cos(2 * Math.PI * 3 * p),
    y: 0.7 * env * Math.cos(2 * Math.PI * 3 * p + Math.PI / 2),
  };
}
