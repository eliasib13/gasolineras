// @vitest-environment node
import { describe, it, expect } from 'vitest';
import {
  AREAS,
  SPAIN_BOUNDS,
  areaById,
  groupsPins,
  isAreaId,
  stationsInArea,
  timeZoneOf,
  type AreaId,
} from './areas';
import { islandOf } from './islands';
import { parseResponse } from './parse';
import fixture from '../test/fixtures/province-38.json';

// Province ids of sample-provincias.json (copied from .factory/research).
const SAMPLE_PROVINCE_IDS = [
  '01', '02', '03', '04', '05', '06', '07', '08', '09', '10', '11', '12', '13', '14', '15', '16', '17', '18',
  '19', '20', '21', '22', '23', '24', '25', '26', '27', '28', '29', '30', '31', '32', '33', '34', '35', '36',
  '37', '38', '39', '40', '41', '42', '43', '44', '45', '46', '47', '48', '49', '50', '51', '52',
];
const ISLAND_IDS = [
  'tenerife', 'la-palma', 'la-gomera', 'el-hierro', 'gran-canaria', 'fuerteventura', 'lanzarote',
  'mallorca', 'menorca', 'ibiza', 'formentera',
];
const CANARY_ISLANDS = ['tenerife', 'la-palma', 'la-gomera', 'el-hierro', 'gran-canaria', 'fuerteventura', 'lanzarote'];

const isIsland = (id: string) => ISLAND_IDS.includes(id);
const provinces = AREAS.filter((a) => !isIsland(a.id));
const islands = AREAS.filter((a) => isIsland(a.id));
const stations = parseResponse(fixture).stations;

describe('AREAS', () => {
  it('has 60 unique ids', () => {
    expect(AREAS).toHaveLength(60);
    expect(new Set(AREAS.map((a) => a.id)).size).toBe(60);
  });

  it('has 49 provinces and 11 islands', () => {
    expect(provinces).toHaveLength(49);
    expect(islands.map((a) => a.id).sort()).toEqual([...ISLAND_IDS].sort());
  });

  it('covers every province of the sample, with 07, 35 and 38 only through islands', () => {
    const covered = new Set(AREAS.map((a) => a.provinceId));
    for (const id of SAMPLE_PROVINCE_IDS) expect(covered.has(id), id).toBe(true);
    const provinceIds = new Set(provinces.map((a) => a.provinceId));
    for (const id of ['07', '35', '38']) expect(provinceIds.has(id), id).toBe(false);
    expect(new Set(islands.map((a) => a.provinceId))).toEqual(new Set(['07', '35', '38']));
  });

  it('gives provinces their own id as province id', () => {
    for (const a of provinces) expect(a.provinceId).toBe(a.id);
  });

  it('holds the table data for a few areas', () => {
    expect(areaById('28')).toMatchObject({
      name: 'Madrid',
      region: 'Comunidad de Madrid',
      provinceId: '28',
      bounds: { south: 39.99, north: 41.16, west: -4.51, east: -3.08 },
    });
    expect(areaById('tenerife')).toMatchObject({
      name: 'Tenerife',
      region: 'Canarias',
      provinceId: '38',
      bounds: { south: 27.95, north: 28.65, west: -16.95, east: -16.1 },
    });
    expect(areaById('formentera').bounds).toEqual({ south: 38.6, north: 38.8, west: 1.3, east: 1.65 });
    expect(areaById('17').aliases).toContain('Gerona');
    expect(areaById('mallorca').aliases).toContain('Palma');
    expect(areaById('lanzarote').aliases).toContain('La Graciosa');
    expect(areaById('gran-canaria').aliases).toContain('Las Palmas');
    expect(areaById('la-gomera').aliases).toContain('Santa Cruz de Tenerife');
  });

  it('has sane bounds for every area, inside Spain', () => {
    for (const a of AREAS) {
      expect(a.bounds.south, a.id).toBeLessThan(a.bounds.north);
      expect(a.bounds.west, a.id).toBeLessThan(a.bounds.east);
      expect(a.bounds.south, a.id).toBeGreaterThanOrEqual(SPAIN_BOUNDS.south);
      expect(a.bounds.north, a.id).toBeLessThanOrEqual(SPAIN_BOUNDS.north);
      expect(a.bounds.west, a.id).toBeGreaterThanOrEqual(SPAIN_BOUNDS.west);
      expect(a.bounds.east, a.id).toBeLessThanOrEqual(SPAIN_BOUNDS.east);
    }
  });

  it('exports the Spain bounds', () => {
    expect(SPAIN_BOUNDS).toEqual({ south: 27.5, west: -18.3, north: 43.9, east: 4.5 });
  });
});

describe('timeZoneOf', () => {
  it('uses the Canary zone for the seven Canary islands', () => {
    for (const id of CANARY_ISLANDS) expect(timeZoneOf(id as AreaId), id).toBe('Atlantic/Canary');
  });

  it('uses Madrid for 28, 51, 52 and mallorca', () => {
    for (const id of ['28', '51', '52', 'mallorca']) expect(timeZoneOf(id as AreaId), id).toBe('Europe/Madrid');
  });

  it('uses Madrid for every area outside the Canary islands', () => {
    for (const a of AREAS) {
      expect(timeZoneOf(a.id), a.id).toBe(CANARY_ISLANDS.includes(a.id) ? 'Atlantic/Canary' : 'Europe/Madrid');
      expect(a.timeZone, a.id).toBe(timeZoneOf(a.id));
    }
  });

  it('gives Madrid for null', () => {
    expect(timeZoneOf(null)).toBe('Europe/Madrid');
  });
});

describe('isAreaId', () => {
  it('accepts province and island ids', () => {
    expect(isAreaId('28')).toBe(true);
    expect(isAreaId('tenerife')).toBe(true);
  });

  it('rejects 38, the empty string, null, numbers and inherited keys', () => {
    expect(isAreaId('38')).toBe(false);
    expect(isAreaId('')).toBe(false);
    expect(isAreaId(null)).toBe(false);
    expect(isAreaId(28)).toBe(false);
    expect(isAreaId('toString')).toBe(false);
  });

  it('accepts every area id', () => {
    for (const a of AREAS) expect(isAreaId(a.id), a.id).toBe(true);
  });
});

describe('areaById', () => {
  it('returns the definition of each area', () => {
    for (const a of AREAS) expect(areaById(a.id)).toBe(a);
  });
});

describe('groupsPins', () => {
  it('is true for all 49 provinces', () => {
    for (const a of provinces) expect(groupsPins(a.id), a.id).toBe(true);
  });

  it('is false for all 11 islands and for null', () => {
    for (const a of islands) expect(groupsPins(a.id), a.id).toBe(false);
    expect(groupsPins(null)).toBe(false);
  });
});

describe('stationsInArea', () => {
  it('has the fixture parsed', () => {
    expect(stations.length).toBeGreaterThan(212);
  });

  it('gives 212 stations for tenerife', () => {
    const result = stationsInArea('tenerife', stations);
    expect(result).toHaveLength(212);
    expect(result.every((s) => islandOf(s) === 'tenerife')).toBe(true);
  });

  it('shares no station between the four islands of province 38 and together covers the fixture', () => {
    const ids = ['tenerife', 'la-palma', 'la-gomera', 'el-hierro'] as const;
    const seen = new Set<string>();
    for (const id of ids) {
      for (const s of stationsInArea(id, stations)) {
        expect(seen.has(s.id), `${id} ${s.id}`).toBe(false);
        seen.add(s.id);
      }
    }
    expect(seen.size).toBe(stations.length);
    expect(seen).toEqual(new Set(stations.map((s) => s.id)));
  });

  it('keeps only La Gomera stations for la-gomera', () => {
    const result = stationsInArea('la-gomera', stations);
    expect(result.length).toBeGreaterThan(0);
    expect(result.every((s) => ['5693', '5711', '5726', '5738', '5739'].includes(s.municipalityId))).toBe(true);
  });

  it('returns a province list unchanged', () => {
    expect(stationsInArea('28', stations)).toBe(stations);
    expect(stationsInArea('28', [])).toEqual([]);
  });
});
