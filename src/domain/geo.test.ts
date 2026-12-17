// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { haversineKm } from './geo';

describe('haversineKm', () => {
  it('returns 0 for a point compared with itself', () => {
    expect(haversineKm({ lat: 28.4682, lon: -16.2546 }, { lat: 28.4682, lon: -16.2546 })).toBe(0);
  });

  it('measures Santa Cruz to Los Cristianos as 64.9 km (+/- 1.0)', () => {
    const d = haversineKm({ lat: 28.4682, lon: -16.2546 }, { lat: 28.0503, lon: -16.7172 });
    expect(Math.abs(d - 64.9)).toBeLessThanOrEqual(1.0);
  });

  it('is symmetric', () => {
    const a = { lat: 28.4682, lon: -16.2546 };
    const b = { lat: 28.0503, lon: -16.7172 };
    expect(haversineKm(a, b)).toBe(haversineKm(b, a));
  });

  it('measures one degree of latitude at the equator as 111.19 km (+/- 0.05)', () => {
    const d = haversineKm({ lat: 0, lon: 0 }, { lat: 1, lon: 0 });
    expect(Math.abs(d - 111.19)).toBeLessThanOrEqual(0.05);
  });
});
