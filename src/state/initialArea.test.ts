// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { initialArea } from './initialArea';
import { FAVORITES_KEY } from './favorites';
import { PREFS_KEY } from './preferences';
import { CACHE_KEY } from './stationCache';
import type { StorageLike } from './preferences';
import { makeStation } from '../test/factories';

const MAP_STYLE_KEY = 'tgp:map-style:v1';
const NEW_USER = { area: null, areaMode: 'auto' };

function memoryStorage(initial: Record<string, string> = {}): StorageLike & { data: Map<string, string> } {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem: (k: string) => (data.has(k) ? data.get(k)! : null),
    setItem: (k: string, v: string) => {
      data.set(k, v);
    },
    removeItem: (k: string) => {
      data.delete(k);
    },
  };
}

function throwingStorage(): StorageLike {
  const boom = (): never => {
    throw new Error('denied');
  };
  return { getItem: boom, setItem: boom, removeItem: boom };
}

const prefs = (blob: unknown) => ({ [PREFS_KEY]: JSON.stringify(blob) });
const favorites = (ids: unknown) => ({ [FAVORITES_KEY]: JSON.stringify(ids) });
const cache = (extra: Record<string, unknown>) => ({
  [CACHE_KEY]: JSON.stringify({
    sourceDate: null,
    fetchedAt: '2026-11-23T09:00:00.000Z',
    stations: [makeStation({ id: 'ok' })],
    ...extra,
  }),
});

describe('initialArea', () => {
  describe('rule 1: a valid saved area', () => {
    it.each(['auto', 'fixed'] as const)('is used with its saved mode %s', (areaMode) => {
      const st = memoryStorage(prefs({ fuel: 'g95', area: '28', areaMode }));
      expect(initialArea(st)).toEqual({ area: '28', areaMode });
    });

    it('without a mode is fixed', () => {
      expect(initialArea(memoryStorage(prefs({ area: 'la-palma' })))).toEqual({ area: 'la-palma', areaMode: 'fixed' });
    });

    it('with an invalid mode is fixed', () => {
      const st = memoryStorage(prefs({ area: '28', areaMode: 'manual' }));
      expect(initialArea(st)).toEqual({ area: '28', areaMode: 'fixed' });
    });

    it('wins over a cache of another area and favourites', () => {
      const st = memoryStorage({
        ...prefs({ area: 'menorca', areaMode: 'fixed' }),
        ...cache({ v: 2, area: '28' }),
        ...favorites(['1']),
      });
      expect(initialArea(st)).toEqual({ area: 'menorca', areaMode: 'fixed' });
    });
  });

  describe('rule 2: a saved mode without a valid area', () => {
    it.each(['auto', 'fixed'])('mode only (%s) has no area and is automatic', (areaMode) => {
      const st = memoryStorage(prefs({ fuel: 'g95', sortBy: 'price', areaMode }));
      expect(initialArea(st)).toEqual({ area: null, areaMode: 'auto' });
    });

    it('treats an unknown area as no area', () => {
      const st = memoryStorage(prefs({ area: '38', areaMode: 'fixed' }));
      expect(initialArea(st)).toEqual({ area: null, areaMode: 'auto' });
    });

    it('wins over the cache and favourites', () => {
      const st = memoryStorage({
        ...prefs({ areaMode: 'auto' }),
        ...cache({ v: 2, area: '28' }),
        ...favorites(['1']),
      });
      expect(initialArea(st)).toEqual({ area: null, areaMode: 'auto' });
    });
  });

  describe('rule 3: an existing user', () => {
    it('with old preferences starts in tenerife', () => {
      const st = memoryStorage(prefs({ fuel: 'diesel', sortBy: 'price', scope: 'all' }));
      expect(initialArea(st)).toEqual({ area: 'tenerife', areaMode: 'auto' });
    });

    it.each([['{bad json'], [''], ['null'], ['{}'], ['[]']])('with the preferences entry %j starts in tenerife', (raw) => {
      expect(initialArea(memoryStorage({ [PREFS_KEY]: raw }))).toEqual({ area: 'tenerife', areaMode: 'auto' });
    });

    it('with only a v1 cache starts in tenerife', () => {
      expect(initialArea(memoryStorage(cache({ v: 1 })))).toEqual({ area: 'tenerife', areaMode: 'auto' });
    });

    it('with only a v2 cache starts in the area of the cache', () => {
      const st = memoryStorage(cache({ v: 2, area: '28' }));
      expect(initialArea(st)).toEqual({ area: '28', areaMode: 'auto' });
    });

    it('with old preferences and a v2 cache starts in the area of the cache', () => {
      const st = memoryStorage({ ...prefs({ fuel: 'g95' }), ...cache({ v: 2, area: 'mallorca' }) });
      expect(initialArea(st)).toEqual({ area: 'mallorca', areaMode: 'auto' });
    });

    it('with only one favourite starts in tenerife', () => {
      expect(initialArea(memoryStorage(favorites(['4321'])))).toEqual({ area: 'tenerife', areaMode: 'auto' });
    });
  });

  describe('rule 4: a new user', () => {
    it('with empty storage has no area and is automatic', () => {
      expect(initialArea(memoryStorage())).toEqual(NEW_USER);
    });

    it('a map style alone is not an existing user', () => {
      expect(initialArea(memoryStorage({ [MAP_STYLE_KEY]: 'satellite' }))).toEqual(NEW_USER);
    });

    it('empty favourites [] are not an existing user', () => {
      expect(initialArea(memoryStorage(favorites([])))).toEqual(NEW_USER);
    });

    it.each([
      ['unparseable', { [CACHE_KEY]: '{bad json' }],
      ['unknown area', cache({ v: 2, area: 'atlantis' })],
    ])('an invalid cache alone (%s) is not an existing user', (_name, entries) => {
      expect(initialArea(memoryStorage(entries))).toEqual(NEW_USER);
    });

    it('null storage is a new user', () => {
      expect(initialArea(null)).toEqual(NEW_USER);
    });

    it('storage that throws is a new user and does not throw', () => {
      expect(initialArea(throwingStorage())).toEqual(NEW_USER);
    });
  });
});
