import { describe, expect, it } from 'vitest';
import { cameraShakeOffset } from '../camera-shake';

describe('cameraShakeOffset', () => {
  it('rests at both window ends and peaks at the cut', () => {
    expect(cameraShakeOffset(0)).toEqual({ x: 0, y: 0 });
    expect(cameraShakeOffset(1).x).toBeCloseTo(0, 10);
    expect(cameraShakeOffset(1).y).toBeCloseTo(0, 10);
    const mid = cameraShakeOffset(0.5);
    expect(Math.abs(mid.x)).toBeCloseTo(1, 10);
    // Peak magnitude never exceeds 1 (the pixel multiplier keeps it in frame).
    for (const p of [0.1, 0.25, 0.4, 0.6, 0.75, 0.9]) {
      const o = cameraShakeOffset(p);
      expect(Math.abs(o.x)).toBeLessThanOrEqual(1);
      expect(Math.abs(o.y)).toBeLessThanOrEqual(0.7 + 1e-9);
    }
  });

  it('oscillates (changes sign) across the window', () => {
    const signs = [0.2, 0.35, 0.65, 0.8].map((p) => Math.sign(cameraShakeOffset(p).x));
    expect(new Set(signs).size).toBeGreaterThan(1);
  });

  it('clamps out-of-range progress', () => {
    expect(cameraShakeOffset(-2)).toEqual({ x: 0, y: 0 });
    expect(cameraShakeOffset(2).x).toBeCloseTo(0, 10);
  });
});
