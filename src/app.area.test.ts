import { describe, expect, it } from 'vitest';
import { areaById, SPAIN_BOUNDS, type AreaId } from './data/areas';
import { PREFS_KEY } from './state/preferences';
import { CACHE_KEY, loadCachedStations } from './state/stationCache';
import { S } from './ui/strings';
import {
  areaDialog, areaLabel, banner, btn, byLabel, chooseArea, fetchError, flush, isAreaDialogOpen, lastMarkers, memoryStorage,
  pendingFetch, restart, result, rows, seedCache, setup, SOURCE_DATE, stA, stB, stC, useAppHarness,
  type FetchStations, type Harness, type MemoryStorage,
} from './test/appHarness';
import { makeStation } from './test/factories';
import type { AppState, StationsResult } from './types';

useAppHarness();

const FAV_KEY = 'tgp:favorites:v1';
const MAP_STYLE_KEY = 'tgp:map-style:v1';

const stM = makeStation({ id: 'M', brand: 'MADRID UNO', lat: 40.4, lon: -3.7, municipalityId: '4354', prices: { g95: 1.7 } });
const stN = makeStation({ id: 'N', brand: 'MADRID DOS', lat: 40.5, lon: -3.6, municipalityId: '4354', prices: { g95: 1.6 } });
const stO = makeStation({
  id: 'O', brand: 'MADRID TRES', lat: 40.3, lon: -3.8, municipalityId: '4354', hours: 'L-D: 06:00-23:30', prices: { diesel: 1.8 },
});
const tenerifeResult = () => result([stA, stB, stC]);
const madridResult = () => result([stM, stN, stO]);

const byArea: FetchStations = (area) => Promise.resolve(area === '28' ? madridResult() : tenerifeResult());
/** Loads Tenerife; every other area fails. */
const onlyTenerife: FetchStations = (area) =>
  area === 'tenerife' ? Promise.resolve(tenerifeResult()) : Promise.reject(fetchError('offline'));

const state = (h: Harness): AppState => h.app.store.getState();
const ids = (h: Harness) => state(h).stations.map((s) => s.id);
const brands = (h: Harness) => rows(h).map((r) => r.querySelector('.station-row__brand')!.textContent);
const listText = (h: Harness) => h.root.querySelector('.list-state')?.textContent ?? '';
const areaButton = (h: Harness) => h.root.querySelector('.area-btn') as HTMLButtonElement;
const searchInput = (h: Harness) => h.root.querySelector('.list-search__input') as HTMLInputElement;
const requestedAreas = (h: Harness) => h.fetchStations.mock.calls.map((c) => c[0]);
const storedPrefs = (storage: MemoryStorage) =>
  JSON.parse(storage.map.get(PREFS_KEY) ?? '{}') as Record<string, unknown>;
const cachedIds = (h: Harness) => {
  const c = loadCachedStations(h.storage);
  return c && { area: c.area, ids: c.stations.map((s) => s.id) };
};
const mapOpts = (h: Harness) => h.createMapView.mock.calls[0]![1] as { bounds?: unknown } | undefined;
const seedPrefs = (prefs: object) => (st: MemoryStorage) => {
  st.map.set(PREFS_KEY, JSON.stringify(prefs));
};
const v1Cache = (): string =>
  JSON.stringify({
    v: 1,
    sourceDate: SOURCE_DATE.toISOString(),
    fetchedAt: '2026-11-23T22:40:00.000Z',
    stations: [stA, stB],
  });

function expectMadridShown(h: Harness): void {
  expect(state(h)).toMatchObject({
    area: '28', status: 'ready', dataSource: 'live', lastError: null, refreshing: false,
  });
  expect(ids(h)).toEqual(['M', 'N', 'O']);
  expect(brands(h)).toEqual(['MADRID DOS', 'MADRID UNO']);
  expect(lastMarkers(h).map((m) => m.id)).toEqual(['N', 'M']);
  expect(cachedIds(h)).toEqual({ area: '28', ids: ['M', 'N', 'O'] });
}

function expectNoData(h: Harness): void {
  expect(ids(h)).toEqual([]);
  expect(rows(h)).toHaveLength(0);
  expect(lastMarkers(h)).toEqual([]);
}

describe('request per area', () => {
  it('asks for the saved area with a signal that is not aborted', async () => {
    const h = setup({ fetch: byArea, prepare: seedPrefs({ area: '28', areaMode: 'fixed' }) });
    expect(h.fetchStations).toHaveBeenCalledTimes(1);
    const [area, signal] = h.fetchStations.mock.calls[0]!;
    expect(area).toBe('28');
    expect(signal).toBeInstanceOf(AbortSignal);
    expect(signal.aborted).toBe(false);
    await flush();
    expectMadridShown(h);
  });

  it('destroy aborts the pending request', () => {
    const p = pendingFetch();
    const h = setup({ fetch: p.fetch });
    expect(p.requests[0]!.signal).toBeInstanceOf(AbortSignal);
    h.app.destroy();
    expect(p.requests[0]!.signal.aborted).toBe(true);
  });

  it('two refreshes of the new area make one request and share its promise', async () => {
    const p = pendingFetch();
    const h = setup({ fetch: p.fetch });
    chooseArea(h, 'Madrid');
    const first = h.app.refresh();
    const second = h.app.refresh();
    expect(second).toBe(first);
    expect(requestedAreas(h)).toEqual(['tenerife', '28']);
    p.requests[1]!.resolve(madridResult());
    await first;
    expectMadridShown(h);
    // The finished request is forgotten: the next refresh asks again.
    void h.app.refresh();
    expect(requestedAreas(h)).toEqual(['tenerife', '28', '28']);
  });
});

describe('late answers after changing area', () => {
  type Settle = (r: ReturnType<typeof pendingFetch>['requests'][number]) => void;
  const outcomes: [string, Settle][] = [
    ['result', (r) => r.resolve(tenerifeResult())],
    ['error', (r) => r.reject(fetchError('timeout'))],
  ];

  it.each(outcomes)('a late %s before the new area has loaded changes nothing', async (_name, settle) => {
    const p = pendingFetch();
    const h = setup({ fetch: p.fetch });
    const oldPromise = h.app.refresh();
    chooseArea(h, 'Madrid');
    expect(p.requests.map((r) => r.area)).toEqual(['tenerife', '28']);
    expect(p.requests.map((r) => r.signal.aborted)).toEqual([true, false]);

    const before = state(h);
    expect(before).toMatchObject({ status: 'loading', refreshing: true, lastError: null });
    settle(p.requests[0]!);
    await expect(oldPromise).resolves.toBeUndefined();
    await flush();
    expect(state(h)).toBe(before);
    expectNoData(h);
    expect(listText(h)).toContain(S.loading);
    expect(cachedIds(h)).toBeNull();

    // The old request must not forget the new one either.
    void h.app.refresh();
    expect(p.requests).toHaveLength(2);

    p.requests[1]!.resolve(madridResult());
    await flush();
    expectMadridShown(h);
  });

  it.each(outcomes)('a late %s after the new area has loaded changes nothing', async (_name, settle) => {
    const p = pendingFetch();
    const h = setup({ fetch: p.fetch });
    const oldPromise = h.app.refresh();
    chooseArea(h, 'Madrid');
    p.requests[1]!.resolve(madridResult());
    await flush();
    expectMadridShown(h);

    const before = state(h);
    settle(p.requests[0]!);
    await expect(oldPromise).resolves.toBeUndefined();
    await flush();
    expect(state(h)).toBe(before);
    expectMadridShown(h);
    expect(p.requests[0]!.signal.aborted).toBe(true);
    expect(p.requests[1]!.signal.aborted).toBe(false);
  });

  it('a request that rejects because it was aborted shows no error', async () => {
    const h = setup({
      fetch: (area, signal) =>
        area === '28'
          ? new Promise<StationsResult>(() => {})
          : new Promise<StationsResult>((_res, rej) => {
              signal.addEventListener('abort', () => rej(fetchError('network')));
            }),
    });
    chooseArea(h, 'Madrid');
    await flush();
    expect(state(h)).toMatchObject({ area: '28', status: 'loading', refreshing: true, lastError: null });
    expect(banner(h).hidden).toBe(true);
  });

  it.each([
    ['in order', [0, 1, 2]],
    ['in reverse order', [2, 1, 0]],
  ])('Tenerife, Madrid, Tenerife with three pending requests, answered %s: only the third counts', async (_n, order) => {
    const p = pendingFetch();
    const h = setup({ fetch: p.fetch });
    chooseArea(h, 'Madrid');
    chooseArea(h, 'Tenerife');
    expect(p.requests.map((r) => r.area)).toEqual(['tenerife', '28', 'tenerife']);
    expect(p.requests.map((r) => r.signal.aborted)).toEqual([true, true, false]);

    const answers = [result([stA]), madridResult(), result([stB])];
    let thirdAnswered = false;
    for (const i of order) {
      p.requests[i]!.resolve(answers[i]!);
      await flush();
      thirdAnswered ||= i === 2;
      expect(ids(h)).toEqual(thirdAnswered ? ['B'] : []);
      expect(state(h).status).toBe(thirdAnswered ? 'ready' : 'loading');
      expect(cachedIds(h)).toEqual(thirdAnswered ? { area: 'tenerife', ids: ['B'] } : null);
    }
  });

  it('a late Madrid result does not replace the Tenerife cache that is being shown', async () => {
    const p = pendingFetch();
    const h = setup({ fetch: p.fetch });
    p.requests[0]!.resolve(tenerifeResult());
    await flush();
    chooseArea(h, 'Madrid');
    chooseArea(h, 'Tenerife');
    const before = state(h);
    expect(ids(h)).toEqual(['A', 'B', 'C']);
    p.requests[1]!.resolve(madridResult());
    await flush();
    expect(state(h)).toBe(before);
    expect(cachedIds(h)).toEqual({ area: 'tenerife', ids: ['A', 'B', 'C'] });
  });
});

describe('changing area', () => {
  it('clears the old area in one state change and keeps the user settings', async () => {
    const p = pendingFetch();
    const h = setup({
      fetch: p.fetch,
      prepare: (st) => {
        seedPrefs({ area: 'tenerife', areaMode: 'auto', fuel: 'g95', sortBy: 'price', scope: 'favorites' })(st);
        st.map.set(FAV_KEY, '["A","B"]');
      },
    });
    p.requests[0]!.resolve(tenerifeResult());
    await flush();
    void h.app.refresh();
    p.requests[1]!.reject(fetchError('timeout'));
    await flush();
    searchInput(h).value = 'alfa';
    searchInput(h).dispatchEvent(new Event('input', { bubbles: true }));
    h.markerClick('A');
    h.app.store.setState({ sheet: 'full' });
    expect(state(h)).toMatchObject({ selectedId: 'A', query: 'alfa', lastError: 'timeout' });
    expect(h.root.querySelector('.station-list-wrap')).toBeNull(); // the detail is shown

    const changes: AppState[] = [];
    const stop = h.app.store.subscribe((s, prev) => {
      if (s.area !== prev.area) changes.push(s);
    });
    chooseArea(h, 'Madrid');
    stop();

    expect(changes).toHaveLength(1);
    expect(changes[0]).toMatchObject({
      area: '28', areaMode: 'fixed', stations: [], sourceDate: null, fetchedAt: null, dataSource: null,
      lastError: null, refreshing: false, status: 'loading', selectedId: null, query: '',
      favorites: ['A', 'B'], fuel: 'g95', sortBy: 'price', scope: 'favorites', sheet: 'full',
    });
    // The list replaces the detail, with an empty search box.
    expect(h.root.querySelector('.station-list-wrap')).not.toBeNull();
    expect(searchInput(h).value).toBe('');
    expect(listText(h)).toContain(S.loading);
    expect(state(h).refreshing).toBe(true);
  });

  it('no state and no pins ever mix two areas, and the grouping flag matches the pins', async () => {
    const h = setup({ fetch: byArea });
    const own: Partial<Record<AreaId, string[]>> = { tenerife: ['A', 'B', 'C'], '28': ['M', 'N', 'O'] };
    const seen = new Set<string>();
    const stop = h.app.store.subscribe((s) => {
      seen.add(`${s.area} ${s.stations.length}`);
      for (const st of s.stations) expect(own[s.area!]).toContain(st.id);
    });
    await flush();
    chooseArea(h, 'Madrid');
    await flush();
    chooseArea(h, 'Tenerife');
    await flush();
    stop();
    expect([...seen]).toEqual(expect.arrayContaining(['tenerife 3', '28 0', '28 3', 'tenerife 0']));

    const calls = h.map.setStations.mock.calls.filter(([markers]) => markers.length > 0);
    expect(calls.length).toBeGreaterThanOrEqual(3);
    for (const [markers, grouped] of calls) {
      const madrid = markers.some((m) => own['28']!.includes(m.id));
      expect(markers.every((m) => own[madrid ? '28' : 'tenerife']!.includes(m.id))).toBe(true);
      expect(grouped).toBe(madrid);
    }
  });

  it('removes the pins at once, with the grouping flag of the new area', async () => {
    const p = pendingFetch();
    const h = setup({ fetch: p.fetch });
    p.requests[0]!.resolve(tenerifeResult());
    await flush();
    expect(h.map.setStations.mock.lastCall![1]).toBe(false);
    expect(lastMarkers(h)).toHaveLength(2);
    chooseArea(h, 'Madrid');
    expect(h.map.setStations.mock.lastCall).toEqual([[], true]);
    p.requests[1]!.resolve(madridResult());
    await flush();
    expect(h.map.setStations.mock.lastCall![1]).toBe(true);
    chooseArea(h, 'El Hierro');
    expect(h.map.setStations.mock.lastCall).toEqual([[], false]);
  });

  it('moves the map to the new area once, and not on a refresh', async () => {
    const h = setup({ fetch: byArea });
    await flush();
    expect(h.map.fitArea).not.toHaveBeenCalled();
    chooseArea(h, 'Madrid');
    await flush();
    await h.app.refresh();
    expect(h.map.fitArea.mock.calls).toEqual([[areaById('28').bounds]]);
    chooseArea(h, 'El Hierro');
    expect(h.map.fitArea).toHaveBeenCalledTimes(2);
    expect(h.map.fitArea).toHaveBeenLastCalledWith(areaById('el-hierro').bounds);
  });

  it('saves the area as fixed, shows its name and marks it in the list', async () => {
    const h = setup({ fetch: byArea });
    expect(areaLabel(h)).toBe('Tenerife');
    chooseArea(h, 'Madrid');
    expect(storedPrefs(h.storage)).toMatchObject({ area: '28', areaMode: 'fixed' });
    expect(areaLabel(h)).toBe('Madrid');
    expect(isAreaDialogOpen(h)).toBe(false);
    await flush();
    areaButton(h).click();
    expect(isAreaDialogOpen(h)).toBe(true);
    const current = Array.from(areaDialog(h)!.querySelectorAll('[aria-current="true"]'));
    expect(current.map((b) => b.textContent)).toEqual(['Madrid']);
    expect(areaDialog(h)!.querySelector('.area-auto')?.getAttribute('aria-pressed')).toBe('false');
  });

  it('choosing the current area only saves the mode', async () => {
    const h = setup({ fetch: byArea, prepare: seedPrefs({ area: 'tenerife', areaMode: 'auto' }) });
    await flush();
    h.markerClick('A');
    const before = state(h);
    expect(before.areaMode).toBe('auto');
    chooseArea(h, 'Tenerife');
    expect(state(h)).toEqual({ ...before, areaMode: 'fixed' });
    expect(state(h).stations).toBe(before.stations);
    expect(storedPrefs(h.storage)).toMatchObject({ area: 'tenerife', areaMode: 'fixed' });
    expect(h.fetchStations).toHaveBeenCalledTimes(1);
    expect(h.map.fitArea).not.toHaveBeenCalled();
    expect(isAreaDialogOpen(h)).toBe(false);
  });

  it('keeps a fuel that the new area does not sell, with the existing message', async () => {
    const h = setup({
      fetch: (area) => Promise.resolve(area === '28' ? result([stM]) : tenerifeResult()),
      prepare: seedPrefs({ area: 'tenerife', areaMode: 'fixed', fuel: 'diesel' }),
    });
    await flush();
    chooseArea(h, 'Madrid');
    await flush();
    expect(state(h).fuel).toBe('diesel');
    expect(listText(h)).toContain(S.noStationsForFuel('Gasóleo A'));
  });

  it('shows times and opening hours in the zone of the area', async () => {
    const h = setup({ fetch: byArea });
    await flush();
    const pill = () => h.root.querySelector('.updated')!.textContent;
    expect(pill()).toContain('Precios: 22:36 ');
    chooseArea(h, 'Madrid');
    await flush();
    // 22:36Z is 23:36 in Madrid, where it is already the next day (23:00Z is 00:00).
    expect(pill()).toContain('Precios: 23/11 23:36 ');
    h.markerClick('O'); // no g95, so it has no list item; open until 23:30
    expect(h.root.querySelector('h2')!.textContent).toContain('MADRID TRES');
    expect(h.root.querySelector('.sheet')!.textContent).toContain(S.closed);
    expect(h.root.querySelector('.sheet')!.textContent).not.toContain(S.open);
  });
});

describe('favourites across areas', () => {
  const withFavourites = (favs: string[]) => (st: MemoryStorage) => {
    seedPrefs({ area: '28', areaMode: 'fixed', scope: 'favorites' })(st);
    st.map.set(FAV_KEY, JSON.stringify(favs));
  };

  it('keeps favourites of another area and says there are none here', async () => {
    const h = setup({ fetch: byArea, prepare: withFavourites(['A', 'B']) });
    await flush();
    expect(rows(h)).toHaveLength(0);
    expect(listText(h)).toBe(S.noFavoritesInArea('Madrid'));
    expect(state(h).favorites).toEqual(['A', 'B']);
    chooseArea(h, 'Tenerife');
    await flush();
    expect(brands(h)).toEqual(['BETA', 'ALFA']);
    expect(h.storage.map.get(FAV_KEY)).toBe('["A","B"]');
  });

  it('counts only the favourites in the area: one that does not sell the fuel', async () => {
    const h = setup({ fetch: byArea, prepare: withFavourites(['A', 'O']) });
    await flush();
    expect(listText(h)).toBe(S.noFavoritesForFuel('Gasolina 95'));
  });

  it('says there are no favourites at all when the total is zero', async () => {
    const h = setup({ fetch: byArea, prepare: withFavourites([]) });
    await flush();
    expect(listText(h)).toBe(S.noFavorites);
  });
});

describe('an area that cannot be loaded', () => {
  it('without a cache: error, nothing from the old area, and its cache is kept', async () => {
    const h = setup({ fetch: onlyTenerife });
    await flush();
    h.win.dispatchEvent(new Event('offline'));
    chooseArea(h, 'Madrid');
    await flush();
    expect(state(h)).toMatchObject({
      area: '28', status: 'error', lastError: 'offline', refreshing: false, dataSource: null, fetchedAt: null,
    });
    expectNoData(h);
    expect(listText(h)).toContain(S.loadFailed);
    expect(listText(h)).toContain(S.errorText('offline'));
    expect(btn(h, S.retry)).toBeDefined();
    expect(banner(h).textContent).toBe(S.offlineNoData);
    expect(cachedIds(h)).toEqual({ area: 'tenerife', ids: ['A', 'B', 'C'] });
    expect(storedPrefs(h.storage)).toMatchObject({ area: '28', areaMode: 'fixed' });
  });

  it('going back offline shows the cache of the previous area at once', async () => {
    const h = setup({ fetch: onlyTenerife });
    await flush();
    chooseArea(h, 'Madrid');
    await flush();
    h.fetchStations.mockImplementation(() => Promise.reject(fetchError('offline')));

    const changes: AppState[] = [];
    h.app.store.subscribe((s, prev) => {
      if (s.area !== prev.area) changes.push(s);
    });
    chooseArea(h, 'Tenerife');
    expect(changes).toHaveLength(1);
    expect(changes[0]).toMatchObject({ area: 'tenerife', status: 'ready', dataSource: 'cache', lastError: null });
    expect(changes[0]!.stations.map((s) => s.id)).toEqual(['A', 'B', 'C']);
    expect(changes[0]!.sourceDate).toEqual(SOURCE_DATE);
    expect(changes[0]!.fetchedAt).not.toBeNull();
    await flush();
    expect(state(h)).toMatchObject({ status: 'ready', dataSource: 'cache', lastError: 'offline' });
    expect(brands(h)).toEqual(['BETA', 'ALFA']);
  });

  it.each([
    ['Reintentar', (h: Harness) => btn(h, S.retry).click()],
    ['coming back online', (h: Harness) => h.win.dispatchEvent(new Event('online'))],
  ])('%s loads the new area', async (_name, act) => {
    const h = setup({ fetch: onlyTenerife });
    await flush();
    chooseArea(h, 'Madrid');
    await flush();
    expect(state(h).status).toBe('error');
    h.fetchStations.mockImplementation(byArea);
    act(h);
    await flush();
    expect(requestedAreas(h)).toEqual(['tenerife', '28', '28']);
    expectMadridShown(h);
  });

  it('never falls back to the cache of another area written by another tab', async () => {
    const p = pendingFetch();
    const h = setup({ fetch: p.fetch, prepare: seedPrefs({ area: '28', areaMode: 'fixed' }) });
    seedCache(h.storage, [stA, stB], 'tenerife');
    p.requests[0]!.reject(fetchError('network'));
    await flush();
    expect(state(h)).toMatchObject({ area: '28', status: 'error', lastError: 'network', dataSource: null });
    expectNoData(h);
    expect(cachedIds(h)).toEqual({ area: 'tenerife', ids: ['A', 'B'] });
  });

  it('falls back to a cache of the same area written by another tab', async () => {
    const p = pendingFetch();
    const h = setup({ fetch: p.fetch });
    chooseArea(h, 'Madrid');
    seedCache(h.storage, [stM, stN], '28');
    p.requests[1]!.reject(fetchError('network'));
    await flush();
    expect(state(h)).toMatchObject({ area: '28', status: 'ready', dataSource: 'cache', lastError: 'network' });
    expect(ids(h)).toEqual(['M', 'N']);
  });
});

describe('start-up', () => {
  it('a saved Madrid with a Tenerife cache shows no Tenerife station, also when loading fails', async () => {
    const p = pendingFetch();
    const h = setup({
      fetch: p.fetch,
      prepare: (st) => {
        seedPrefs({ area: '28', areaMode: 'fixed' })(st);
        seedCache(st, [stA, stB], 'tenerife');
      },
    });
    expect(state(h)).toMatchObject({ area: '28', status: 'loading', dataSource: null, fetchedAt: null });
    expectNoData(h);
    p.requests[0]!.reject(fetchError('network'));
    await flush();
    expect(state(h).status).toBe('error');
    for (const [markers] of h.map.setStations.mock.calls) expect(markers).toEqual([]);
  });

  it('a saved Madrid with a Madrid cache shows it at once, grouped, on a map of Madrid', () => {
    const h = setup({
      fetch: pendingFetch().fetch,
      prepare: (st) => {
        seedPrefs({ area: '28', areaMode: 'fixed' })(st);
        seedCache(st, [stM, stN], '28');
      },
    });
    expect(state(h)).toMatchObject({ area: '28', status: 'ready', dataSource: 'cache' });
    expect(brands(h)).toEqual(['MADRID DOS', 'MADRID UNO']);
    expect(h.map.setStations.mock.lastCall![1]).toBe(true);
    expect(mapOpts(h)?.bounds).toEqual(areaById('28').bounds);
    expect(isAreaDialogOpen(h)).toBe(false);
  });

  it.each<[string, (st: MemoryStorage) => void, Partial<AppState>]>([
    ['only a v1 cache', (st) => st.map.set(CACHE_KEY, v1Cache()), { status: 'ready', dataSource: 'cache' }],
    ['only favourites', (st) => st.map.set(FAV_KEY, '["A"]'), { status: 'loading', favorites: ['A'] }],
    [
      'old preferences',
      seedPrefs({ fuel: 'diesel', sortBy: 'price', scope: 'favorites' }),
      { status: 'loading', fuel: 'diesel', sortBy: 'price', scope: 'favorites' },
    ],
  ])('an existing user with %s starts in Tenerife and it is saved at once', async (_name, prepare, expected) => {
    const h = setup({ fetch: byArea, seedArea: false, prepare });
    expect(state(h)).toMatchObject({ area: 'tenerife', areaMode: 'auto', ...expected });
    const s = state(h);
    expect(storedPrefs(h.storage)).toEqual({
      fuel: s.fuel, sortBy: s.sortBy, scope: s.scope, area: 'tenerife', areaMode: 'auto',
    });
    expect(isAreaDialogOpen(h)).toBe(false);
    expect(mapOpts(h)?.bounds).toEqual(areaById('tenerife').bounds);
    expect(requestedAreas(h)).toEqual(['tenerife']);
    await flush();
    expect(ids(h)).toEqual(['A', 'B', 'C']);
    expect(h.map.setStations.mock.lastCall![1]).toBe(false);
    expect(areaLabel(h)).toBe('Tenerife');
  });

  it('the choice survives a restart, and changing fuel keeps it', async () => {
    const first = setup({ fetch: byArea });
    await flush();
    chooseArea(first, 'Madrid');
    await flush();
    btn(first, 'Diésel').click();
    expect(storedPrefs(first.storage)).toMatchObject({ area: '28', areaMode: 'fixed', fuel: 'diesel' });

    const second = restart(first, { fetch: byArea });
    expect(state(second)).toMatchObject({
      area: '28', areaMode: 'fixed', fuel: 'diesel', status: 'ready', dataSource: 'cache',
    });
    expect(isAreaDialogOpen(second)).toBe(false);
    expect(requestedAreas(second)).toEqual(['28']);
  });

  it('changing fuel, sort or scope keeps the automatic mode of an existing user', async () => {
    const h = setup({ fetch: byArea, seedArea: false, prepare: seedPrefs({ fuel: 'g95' }) });
    await flush();
    for (const label of ['Diésel', S.sortCheapest, S.scopeFavorites]) {
      h.storage.map.delete(PREFS_KEY);
      btn(h, label).click();
      expect(storedPrefs(h.storage), label).toMatchObject({ area: 'tenerife', areaMode: 'auto' });
    }
  });
});

describe('new user', () => {
  const newUser = (opts: { prepare?: (st: MemoryStorage) => void; storage?: MemoryStorage } = {}) =>
    setup({ fetch: byArea, seedArea: false, ...opts });
  /** Without permission the app cannot find the area, so the list opens by itself. */
  const deniedUser = (opts: Parameters<typeof newUser>[0] = {}) => {
    const h = newUser(opts);
    h.geo.error(1);
    return h;
  };
  const cancel = (h: Harness) => {
    // What the browser does on Escape: the event, then the dialog closes itself.
    areaDialog(h)!.dispatchEvent(new Event('cancel', { cancelable: true }));
    areaDialog(h)!.removeAttribute('open');
  };

  it.each<[string, (st: MemoryStorage) => void]>([
    ['empty storage', () => {}],
    ['only a map style', (st) => st.map.set(MAP_STYLE_KEY, 'osm')],
    ['preferences saved before choosing', seedPrefs({ fuel: 'g95', sortBy: 'price', areaMode: 'auto' })],
  ])('with %s and no location permission: the list of areas opens over a map of Spain and nothing is requested', async (_name, prepare) => {
    const h = deniedUser({ prepare });
    expect(state(h).area).toBeNull();
    expect(isAreaDialogOpen(h)).toBe(true);
    expect(mapOpts(h)?.bounds ?? SPAIN_BOUNDS).toEqual(SPAIN_BOUNDS);
    expect(areaLabel(h)).toBe(S.chooseArea);

    await h.app.refresh();
    h.win.dispatchEvent(new Event('online'));
    h.doc.dispatchEvent(new Event('visibilitychange'));
    await flush();
    expect(h.fetchStations).not.toHaveBeenCalled();
    expect(state(h)).toMatchObject({ refreshing: false, lastError: null, stations: [] });
    expect(byLabel(h, S.refresh).disabled).toBe(true);
    expect(h.map.focus).not.toHaveBeenCalled();
  });

  it('choosing an area loads it, saves it and moves the map', async () => {
    const h = newUser();
    chooseArea(h, 'Madrid');
    expect(isAreaDialogOpen(h)).toBe(false);
    expect(storedPrefs(h.storage)).toMatchObject({ area: '28', areaMode: 'fixed' });
    expect(h.map.fitArea.mock.calls).toEqual([[areaById('28').bounds]]);
    expect(requestedAreas(h)).toEqual(['28']);
    await flush();
    expectMadridShown(h);
  });

  it.each<[string, (h: Harness) => void]>([
    ['the close button', (h) => (areaDialog(h)!.querySelector('.area-picker-close') as HTMLButtonElement).click()],
    ['Escape', cancel],
  ])('%s closes the list, it stays closed, and both buttons open it again', async (_name, close) => {
    const h = deniedUser();
    expect(isAreaDialogOpen(h)).toBe(true);
    const search = areaDialog(h)!.querySelector('.area-search') as HTMLInputElement;
    search.value = 'gerona';
    search.dispatchEvent(new Event('input', { bubbles: true }));
    close(h);
    expect(isAreaDialogOpen(h)).toBe(false);
    h.app.store.setState({ online: false, now: new Date(Date.now() + 30_000) });
    expect(isAreaDialogOpen(h)).toBe(false);
    expect(listText(h)).toContain(S.chooseAreaHelp);
    expect(listText(h)).not.toContain(S.locationPending); // the location is denied, so nothing is searching

    (h.root.querySelector('.choose-area-btn') as HTMLButtonElement).click();
    expect(isAreaDialogOpen(h)).toBe(true);
    expect(search.value).toBe(''); // reopened, not still open: it starts with the whole list
    close(h);
    areaButton(h).click();
    expect(isAreaDialogOpen(h)).toBe(true);
    chooseArea(h, 'Madrid');
    await flush();
    expectMadridShown(h);
  });

  it('a setting changed before choosing an area is kept, and the next visit still asks for an area', () => {
    const first = deniedUser({ storage: memoryStorage() });
    expect(isAreaDialogOpen(first)).toBe(true);
    btn(first, S.scopeFavorites).click();
    expect(storedPrefs(first.storage)).toMatchObject({ scope: 'favorites', areaMode: 'auto' });
    expect(storedPrefs(first.storage)).not.toHaveProperty('area');
    const second = restart(first);
    second.geo.error(1);
    expect(state(second)).toMatchObject({ area: null, scope: 'favorites' });
    expect(isAreaDialogOpen(second)).toBe(true);
  });
});

describe('location inside and outside the area', () => {
  const inMadrid = { prepare: seedPrefs({ area: '28', areaMode: 'fixed' }), fetch: byArea };

  it('the first fix inside the area centres the map once', async () => {
    const h = setup(inMadrid);
    await flush();
    h.geo.success(40.4, -3.7);
    h.geo.success(40.5, -3.6);
    expect(h.map.focus.mock.calls).toEqual([[{ lat: 40.4, lon: -3.7 }, 13]]);
  });

  it('a fix outside the area neither centres the map nor changes the area', async () => {
    const h = setup(inMadrid);
    await flush();
    h.geo.success(28.2, -16.5); // Tenerife
    expect(h.map.focus).not.toHaveBeenCalled();
    expect(state(h).area).toBe('28');
    expect(requestedAreas(h)).toEqual(['28']);
  });
});

describe('start-up writes and repeated actions', () => {
  it('a new user has no stored preferences after start-up', () => {
    const h = setup({ seedArea: false });
    expect(h.storage.map.has(PREFS_KEY)).toBe(false);
    expect(h.storage.setItem.mock.calls.filter((c) => c[0] === PREFS_KEY)).toHaveLength(0);
  });

  it('a user with a saved area causes no preferences write at start-up', () => {
    const h = setup({ prepare: seedPrefs({ area: '28', areaMode: 'fixed' }) });
    expect(h.storage.setItem.mock.calls.filter((c) => c[0] === PREFS_KEY)).toHaveLength(0);
    expect(storedPrefs(h.storage)).toEqual({ area: '28', areaMode: 'fixed' });
  });

  it('focuses the map on the first GPS fix only', () => {
    const h = setup();
    h.geo.success(28.2, -16.5);
    h.geo.success(28.25, -16.45);
    expect(h.map.focus).toHaveBeenCalledTimes(1);
    expect(h.map.focus).toHaveBeenCalledWith({ lat: 28.2, lon: -16.5 }, 13);
  });

  it('choosing the current area again still lets the picker be reopened', () => {
    const h = setup();
    chooseArea(h, 'Tenerife');
    expect(isAreaDialogOpen(h)).toBe(false);
    areaButton(h).click();
    expect(isAreaDialogOpen(h)).toBe(true);
  });
});

describe('open area picker and store ticks', () => {
  const option = (h: Harness, name: string) =>
    Array.from(areaDialog(h)!.querySelectorAll<HTMLButtonElement>('.area-option')).find((b) => b.textContent === name)!;

  function openWithFocus(h: Harness): HTMLButtonElement {
    areaButton(h).click();
    expect(isAreaDialogOpen(h)).toBe(true);
    const node = option(h, 'Madrid');
    node.focus();
    expect(document.activeElement).toBe(node);
    return node;
  }

  it('keeps the same option nodes and keyboard focus while unrelated store updates arrive', async () => {
    const h = setup({ fetch: byArea });
    await flush();
    const node = openWithFocus(h);
    const list = areaDialog(h)!.querySelector('.area-list')!;
    const group = list.firstElementChild;

    h.geo.success(28.2, -16.5);
    h.geo.success(28.25, -16.45);
    h.app.store.setState({ query: 'abc' });
    h.app.store.setState({ fuel: 'diesel' });
    h.app.store.setState({ now: new Date(Date.now() + 60_000) });

    expect(option(h, 'Madrid')).toBe(node);
    expect(list.firstElementChild).toBe(group);
    expect(document.activeElement).toBe(node);
    expect(isAreaDialogOpen(h)).toBe(true);
  });

  it('keeps the same option nodes when a refresh result arrives', async () => {
    const h = setup({ fetch: byArea });
    await flush();
    const node = openWithFocus(h);
    h.app.store.setState({ refreshing: true });
    h.app.store.setState({ refreshing: false, stations: [stA], sourceDate: new Date() });
    expect(option(h, 'Madrid')).toBe(node);
    expect(document.activeElement).toBe(node);
  });

  it('rebuilds the options and moves aria-current when the current area changes', async () => {
    const h = setup({ fetch: byArea });
    await flush();
    const node = openWithFocus(h);
    expect(state(h).area).toBe('tenerife');
    h.app.store.setState({ area: '28' });
    const madrid = option(h, 'Madrid');
    expect(madrid).not.toBe(node);
    expect(Array.from(areaDialog(h)!.querySelectorAll('[aria-current="true"]')).map((b) => b.textContent)).toEqual(['Madrid']);
  });

  it('rebuilds the options when the area mode changes', async () => {
    const h = setup({ fetch: byArea });
    await flush();
    const node = openWithFocus(h);
    h.app.store.setState({ areaMode: state(h).areaMode === 'auto' ? 'fixed' : 'auto' });
    expect(option(h, 'Madrid')).not.toBe(node);
  });
});
