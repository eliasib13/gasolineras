// @vitest-environment node
import { describe, it, expect, vi } from 'vitest';
import { detectArea, MAX_DISTANCE_KM, HYSTERESIS_KM, type AreaIndex } from './detectArea';
import { AREA_INDEX } from '../data/areaIndex';
import { islandOf } from '../data/islands';
import { parseResponse } from '../data/parse';
import { haversineKm } from '../domain/geo';
import type { LatLon } from '../types';
import fixture from '../test/fixtures/province-38.json';

const fake = vi.hoisted(() => ({ on: false }));
vi.mock('../domain/geo', async (orig) => {
  const actual = await orig<typeof import('../domain/geo')>();
  // When on, the "distance" to a point is its latitude, so tests can pick exact km values.
  return { ...actual, haversineKm: (a: LatLon, b: LatLon) => (fake.on ? b.lat : actual.haversineKm(a, b)) };
});

const at = (lat: number, lon: number) => ({ lat, lon });

describe('constants', () => {
  it('uses 40 km and 5 km', () => {
    expect(MAX_DISTANCE_KM).toBe(40);
    expect(HYSTERESIS_KM).toBe(5);
  });
});

describe('detectArea with the real index and no current area', () => {
  const cases: [string, number, number, string][] = [
    ['Madrid', 40.42, -3.7, '28'],
    ['Barcelona', 41.39, 2.17, '08'],
    ['Sevilla', 37.39, -5.98, '41'],
    ['Palma', 39.57, 2.65, 'mallorca'],
    ['Maó', 39.89, 4.26, 'menorca'],
    ['Eivissa', 38.91, 1.43, 'ibiza'],
    ['Arrecife', 28.96, -13.55, 'lanzarote'],
    ['Ceuta', 35.89, -5.32, '51'],
    ['Melilla', 35.29, -2.94, '52'],
    ['Elvas', 38.88, -7.16, '06'],
    ['Andorra la Vella', 42.51, 1.52, '25'],
    ['Bayonne', 43.49, -1.47, '31'],
    ['Perpignan', 42.69, 2.89, '17'],
    ['Gibraltar', 36.14, -5.35, '11'],
    ['Tangier', 35.77, -5.8, '11'],
    ['Tetuán', 35.57, -5.37, '51'],
    ['Nador', 35.17, -2.93, '52'],
  ];
  it.each(cases)('%s', (_n, lat, lon, expected) => {
    expect(detectArea(at(lat, lon), null)).toBe(expected);
  });

  const outside: [string, number, number][] = [
    ['Faro', 37.02, -7.93],
    ['Pau', 43.3, -0.37],
    ['Porto', 41.15, -8.61],
    ['Toulouse', 43.6, 1.44],
    ['Lisbon', 38.72, -9.14],
    ['Paris', 48.86, 2.35],
    ['middle of the Atlantic', 35, -30],
    ['null island', 0, 0],
  ];
  it.each(outside)('%s is outside', (_n, lat, lon) => {
    expect(detectArea(at(lat, lon), null)).toBeNull();
  });

  it('detects every station of province 38 as its own island', () => {
    const stations = parseResponse(fixture).stations;
    expect(stations.length).toBeGreaterThan(0);
    for (const s of stations) {
      const own = islandOf(s);
      expect(own, s.id).not.toBeNull();
      expect(detectArea(at(s.lat, s.lon), null), s.id).toBe(own);
    }
  });

  it('gives an island rather than the province for a Canary position', () => {
    expect(detectArea(at(28.47, -16.25), null)).toBe('tenerife');
    expect(detectArea(at(28.1, -15.43), null)).toBe('gran-canaria');
  });
});

describe('detectArea near a border with a current area', () => {
  it('keeps Madrid at Azuqueca', () => {
    expect(detectArea(at(40.56, -3.27), '28')).toBe('28');
  });
  it('switches to Toledo at Seseña', () => {
    expect(detectArea(at(40.1, -3.7), '28')).toBe('45');
  });
  it('switches to Guadalajara at Guadalajara', () => {
    expect(detectArea(at(40.63, -3.16), '28')).toBe('19');
  });
  it('does not keep a current area that is outside', () => {
    expect(detectArea(at(48.86, 2.35), '28')).toBeNull();
  });
});

describe('detectArea with a small made-up index', () => {
  const KM_PER_DEG = (6371.0088 * Math.PI) / 180;
  const ORIGIN = at(40, 0);
  // A point due north of the origin at the given distance.
  const north = (km: number): [number, number] => [40 + km / KM_PER_DEG, 0];
  const south = (km: number): [number, number] => [40 - km / KM_PER_DEG, 0];

  it('the helpers measure what they claim', () => {
    expect(haversineKm(ORIGIN, at(...north(10)))).toBeCloseTo(10, 6);
    expect(haversineKm(ORIGIN, at(...south(10)))).toBeCloseTo(10, 6);
  });

  it('is inside at 39.9 km and outside at 40.1 km', () => {
    expect(detectArea(ORIGIN, null, { '28': [north(39.9)] })).toBe('28');
    expect(detectArea(ORIGIN, null, { '28': [north(40.1)] })).toBeNull();
  });

  it('uses the nearest point of an area, not the first', () => {
    const idx: AreaIndex = { '28': [north(100), south(30), north(60)] };
    expect(detectArea(ORIGIN, null, idx)).toBe('28');
  });

  it('picks the nearest area', () => {
    const idx: AreaIndex = { '28': [north(20)], '19': [south(10)] };
    expect(detectArea(ORIGIN, null, idx)).toBe('19');
  });

  it('keeps the current area when it is 4.9 km further and switches at 5.1 km', () => {
    expect(detectArea(ORIGIN, '19', { '28': [north(10)], '19': [south(14.9)] })).toBe('19');
    expect(detectArea(ORIGIN, '19', { '28': [north(10)], '19': [south(15.1)] })).toBe('28');
  });

  it('keeps the current area when it is the nearest', () => {
    expect(detectArea(ORIGIN, '19', { '28': [north(15)], '19': [south(10)] })).toBe('19');
  });

  it('does not keep a current area 40.1 km away although it is within the margin', () => {
    const idx: AreaIndex = { '28': [north(37)], '19': [south(40.1)] };
    expect(detectArea(ORIGIN, '19', idx)).toBe('28');
  });

  it('keeps a current area 39.9 km away when the nearest is 36 km away', () => {
    const idx: AreaIndex = { '28': [north(36)], '19': [south(39.9)] };
    expect(detectArea(ORIGIN, '19', idx)).toBe('19');
  });

  it('is outside when even the nearest is over 40 km, whatever the current area', () => {
    const idx: AreaIndex = { '28': [north(40.1)], '19': [south(41)] };
    expect(detectArea(ORIGIN, '19', idx)).toBeNull();
    expect(detectArea(ORIGIN, '28', idx)).toBeNull();
  });

  it('gives a tie to the first area in AREAS order', () => {
    const idx: AreaIndex = { '45': [north(10)], '19': [south(10)], '28': [north(10)] };
    expect(detectArea(ORIGIN, null, idx)).toBe('19');
    const idx2: AreaIndex = { 'la-palma': [north(10)], 'tenerife': [south(10)] };
    expect(detectArea(ORIGIN, null, idx2)).toBe('tenerife');
    // '10' is inserted first and JS keeps it ahead of '01' in key order,
    // but AREAS lists '01' first, so the expected winner is '01'.
    const idx3: AreaIndex = { '10': [north(10)], '01': [south(10)] };
    expect(detectArea(ORIGIN, null, idx3)).toBe('01');
  });

  it('ignores areas missing from the index, including the current one', () => {
    expect(detectArea(ORIGIN, '45', { '28': [north(10)] })).toBe('28');
    expect(detectArea(ORIGIN, '45', {})).toBeNull();
    expect(detectArea(ORIGIN, null, { '28': [] })).toBeNull();
  });

  it('is deterministic', () => {
    const idx: AreaIndex = { '28': [north(10)], '19': [south(12)] };
    const first = detectArea(ORIGIN, '19', idx);
    expect(detectArea(ORIGIN, '19', idx)).toBe(first);
  });
});

describe('detectArea default index', () => {
  it('uses AREA_INDEX when none is given', () => {
    const [lat, lon] = AREA_INDEX['28'][0]!;
    expect(detectArea(at(lat, lon), null)).toBe('28');
    expect(detectArea(at(lat, lon), null, AREA_INDEX)).toBe('28');
  });
});

describe('detectArea exact boundaries (distance = point latitude)', () => {
  const run = <T>(f: () => T): T => {
    fake.on = true;
    try {
      return f();
    } finally {
      fake.on = false;
    }
  };
  const P = at(0, 0);

  it('accepts a nearest area at exactly 40 km and rejects just over', () => {
    expect(run(() => detectArea(P, null, { '28': [[40, 0]] }))).toBe('28');
    expect(run(() => detectArea(P, null, { '28': [[40.0001, 0]] }))).toBeNull();
  });

  it('keeps the current area at exactly 5 km further and switches just over', () => {
    expect(run(() => detectArea(P, '19', { '28': [[10, 0]], '19': [[15, 0]] }))).toBe('19');
    expect(run(() => detectArea(P, '19', { '28': [[10, 0]], '19': [[15.0001, 0]] }))).toBe('28');
  });

  it('keeps a current area at exactly 40 km and drops it just over', () => {
    expect(run(() => detectArea(P, '19', { '28': [[36, 0]], '19': [[40, 0]] }))).toBe('19');
    expect(run(() => detectArea(P, '19', { '28': [[36, 0]], '19': [[40.0001, 0]] }))).toBe('28');
  });

  it('ignores a current area missing from a partial index', () => {
    expect(run(() => detectArea(P, '19', { '28': [[10, 0]] }))).toBe('28');
    expect(run(() => detectArea(P, '19', { '19': [], '28': [[50, 0]] }))).toBeNull();
  });
});
