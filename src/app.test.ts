import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { formatDistance } from './domain/format';
import { haversineKm } from './domain/geo';
import { loadCachedStations } from './state/stationCache';
import { PREFS_KEY } from './state/preferences';
import { S } from './ui/strings';
import {
  banner, btn, byLabel, cachedWhen, chooseArea, deferred, fetchError, flush, lastMarkers, memoryStorage, rafQueue,
  result, rows, seedCache, setup, stA, stB, stC, useAppHarness, type Harness,
} from './test/appHarness';
import { makeStation } from './test/factories';
import { narrowMatchMedia, replaceMatchMedia } from './test/matchMedia';
import type { StationsResult } from './types';

useAppHarness();

describe('createApp', () => {
  it('1. starts loading, then shows sorted stations and markers', async () => {
    const d = deferred<StationsResult>();
    const h = setup({ fetch: () => d.promise });
    expect(h.app.store.getState().status).toBe('loading');
    expect(h.root.querySelector('.list-state')?.textContent).toContain(S.loading);
    expect(h.root.querySelector('.map')).not.toBeNull();
    expect(h.root.querySelector('.top-bar')).not.toBeNull();

    d.resolve(result([stA, stB, stC]));
    await flush();
    expect(h.app.store.getState().status).toBe('ready');
    const r = rows(h);
    expect(r).toHaveLength(2);
    expect(r[0]!.textContent).toContain('BETA');
    expect(r[1]!.textContent).toContain('ALFA');
    expect(lastMarkers(h)).toHaveLength(2);
  });

  it('2. failing first fetch shows error with Retry, and retry recovers', async () => {
    let fail = true;
    const h = setup({
      fetch: () => (fail ? Promise.reject(fetchError('network')) : Promise.resolve(result([stA, stB, stC]))),
    });
    await flush();
    expect(h.app.store.getState().status).toBe('error');
    const state = h.root.querySelector('.list-state')!;
    expect(state.textContent).toContain(S.loadFailed);
    expect(state.textContent).toContain(S.errorText('network'));
    expect(banner(h).textContent).toContain(S.errorText('network'));
    fail = false;
    const calls = h.fetchStations.mock.calls.length;
    btn(h, S.retry).click();
    await flush();
    expect(h.fetchStations.mock.calls.length).toBe(calls + 1);
    expect(h.app.store.getState().status).toBe('ready');
    expect(banner(h).hidden).toBe(true);
    expect(rows(h)).toHaveLength(2);
  });

  it('3. refresh failure with data keeps stations and shows stale banner', async () => {
    const h = setup();
    await flush();
    h.fetchStations.mockImplementation(() => Promise.reject(fetchError('timeout')));
    await h.app.refresh();
    await flush();
    const s = h.app.store.getState();
    expect(s.status).toBe('ready');
    expect(s.stations).toHaveLength(3);
    expect(s.lastError).toBe('timeout');
    expect(banner(h).hidden).toBe(false);
    expect(banner(h).textContent).toContain(S.staleData(S.errorText('timeout'), cachedWhen()));
  });

  it('4. concurrent refresh calls fetch once', async () => {
    const d = deferred<StationsResult>();
    const h = setup({ fetch: () => d.promise });
    expect(h.fetchStations).toHaveBeenCalledTimes(1);
    const p1 = h.app.refresh();
    const p2 = h.app.refresh();
    expect(h.fetchStations).toHaveBeenCalledTimes(1);
    d.resolve(result([stA, stB, stC]));
    await Promise.all([p1, p2]);
    expect(h.fetchStations).toHaveBeenCalledTimes(1);
    expect(h.app.store.getState().status).toBe('ready');
  });

  it('5. resets selectedId when the station disappears after refresh', async () => {
    const h = setup();
    await flush();
    h.markerClick('B');
    expect(h.app.store.getState().selectedId).toBe('B');
    h.fetchStations.mockImplementation(() => Promise.resolve(result([stA, stC])));
    await h.app.refresh();
    expect(h.app.store.getState().selectedId).toBeNull();
  });

  it('6. fuel chip sets fuel, persists it and re-sends markers', async () => {
    const h = setup();
    await flush();
    const before = h.map.setStations!.mock.calls.length;
    btn(h, 'Diésel').click();
    expect(h.app.store.getState().fuel).toBe('diesel');
    expect(JSON.parse(h.storage.getItem(PREFS_KEY)!).fuel).toBe('diesel');
    expect(h.map.setStations!.mock.calls.length).toBeGreaterThan(before);
    const vms = lastMarkers(h);
    expect(vms).toHaveLength(1);
    expect(vms[0]!.id).toBe('C');
  });

  it('7. initial state uses stored preferences', async () => {
    const h = setup({
      prepare: (st) => st.setItem(PREFS_KEY, JSON.stringify({ fuel: 'diesel', sortBy: 'price' })),
    });
    const s = h.app.store.getState();
    expect(s.fuel).toBe('diesel');
    expect(s.sortBy).toBe('price');
    await flush();
    expect(rows(h)).toHaveLength(1);
  });

  it('8. first geo fix inside Tenerife focuses once at zoom 13 and sorts by distance', async () => {
    const h = setup();
    await flush();
    expect(rows(h)[0]!.textContent).toContain('BETA');
    h.geo.success(28.1, -16.7, 15);
    const s = h.app.store.getState();
    expect(s.geo.status).toBe('ok');
    expect(s.geo.position).toEqual({ lat: 28.1, lon: -16.7 });
    expect(h.map.setUserPosition).toHaveBeenCalledWith({ lat: 28.1, lon: -16.7 }, 15);
    expect(h.map.focus).toHaveBeenCalledTimes(1);
    expect(h.map.focus).toHaveBeenCalledWith({ lat: 28.1, lon: -16.7 }, 13);
    expect(rows(h)[0]!.textContent).toContain('ALFA');

    h.geo.success(28.3, -16.4);
    expect(h.map.focus).toHaveBeenCalledTimes(1);
  });

  it('8b. a first fix outside Tenerife does not focus', async () => {
    const h = setup();
    await flush();
    h.geo.success(40.4, -3.7);
    expect(h.app.store.getState().geo.status).toBe('ok');
    expect(h.map.focus).not.toHaveBeenCalled();
  });

  it('9. geo denied disables Nearest and Locate shows a transient help banner', async () => {
    const h = setup();
    await flush();
    h.geo.error(1);
    expect(h.app.store.getState().geo.status).toBe('denied');
    expect(btn(h, S.sortNearest).disabled).toBe(true);
    expect(h.root.textContent).toContain(S.locationDenied);
    byLabel(h, S.locate).click();
    expect(banner(h).hidden).toBe(false);
    expect(banner(h).textContent).toContain(S.locationDeniedHelp);
    vi.advanceTimersByTime(6000);
    expect(banner(h).textContent ?? '').not.toContain(S.locationDeniedHelp);
  });

  it('10. Locate with a known position focuses at zoom 15', async () => {
    const h = setup();
    await flush();
    h.geo.success(28.1, -16.7);
    h.map.focus!.mockClear();
    byLabel(h, S.locate).click();
    expect(h.map.focus).toHaveBeenCalledWith({ lat: 28.1, lon: -16.7 }, 15);
  });

  it('10b. Locate with no fix and pending status does nothing', async () => {
    const h = setup();
    await flush();
    byLabel(h, S.locate).click();
    expect(h.map.focus).not.toHaveBeenCalled();
    expect(banner(h).textContent ?? '').not.toContain(S.locationDeniedHelp);
  });

  it('11. marker click opens the detail, raises the sheet, Back returns to list', async () => {
    const h = setup();
    await flush();
    expect(h.app.store.getState().sheet).toBe('peek');
    h.markerClick('B');
    const s = h.app.store.getState();
    expect(s.selectedId).toBe('B');
    expect(s.sheet).toBe('half');
    expect(h.root.querySelector('.sheet')!.classList.contains('sheet--half')).toBe(true);
    expect(h.root.querySelector('h2')!.textContent).toContain('BETA');
    expect(h.root.querySelector('.station-list')).toBeNull();
    btn(h, S.back).click();
    expect(h.app.store.getState().selectedId).toBeNull();
    expect(rows(h)).toHaveLength(2);
  });

  it('12. list row click selects and focuses the station', async () => {
    const h = setup();
    await flush();
    (rows(h)[0] as HTMLElement).click();
    const s = h.app.store.getState();
    expect(s.selectedId).toBe('B');
    expect(s.sheet).toBe('half');
    expect(h.map.focus).toHaveBeenCalledWith({ lat: stB.lat, lon: stB.lon });
    expect(h.root.querySelector('h2')!.textContent).toContain('BETA');
  });

  it('13. the 30 s tick updates now', async () => {
    const h = setup();
    await flush();
    const before = h.app.store.getState().now.getTime();
    vi.advanceTimersByTime(30000);
    const after = h.app.store.getState().now.getTime();
    expect(after - before).toBe(30000);
    expect(after).toBe(Date.now());
  });

  it('14. offline/online events', async () => {
    const h = setup();
    await flush();
    h.win.dispatchEvent(new Event('offline'));
    expect(h.app.store.getState().online).toBe(false);
    expect(banner(h).hidden).toBe(false);
    expect(banner(h).textContent).toContain(S.offlineWithData(cachedWhen()));

    // online with lastError -> refetch
    h.fetchStations.mockImplementationOnce(() => Promise.reject(fetchError('timeout')));
    await h.app.refresh();
    expect(h.app.store.getState().lastError).toBe('timeout');
    const calls = h.fetchStations.mock.calls.length;
    h.win.dispatchEvent(new Event('online'));
    expect(h.app.store.getState().online).toBe(true);
    expect(h.fetchStations.mock.calls.length).toBe(calls + 1);
    await flush();
    expect(h.app.store.getState().lastError).toBeNull();

    // online without error and live data -> no fetch
    const calls2 = h.fetchStations.mock.calls.length;
    h.win.dispatchEvent(new Event('online'));
    await flush();
    expect(h.fetchStations.mock.calls.length).toBe(calls2);
  });

  it('15. visibilitychange refreshes only when visible and data older than 30 min', async () => {
    const h = setup();
    await flush();
    const base = h.fetchStations.mock.calls.length;

    vi.advanceTimersByTime(5 * 60_000);
    h.doc.dispatchEvent(new Event('visibilitychange'));
    expect(h.fetchStations.mock.calls.length).toBe(base);

    vi.advanceTimersByTime(26 * 60_000); // now 31 min old
    h.doc.visibilityState = 'hidden';
    h.doc.dispatchEvent(new Event('visibilitychange'));
    expect(h.fetchStations.mock.calls.length).toBe(base);

    h.doc.visibilityState = 'visible';
    h.doc.dispatchEvent(new Event('visibilitychange'));
    expect(h.fetchStations.mock.calls.length).toBe(base + 1);
  });

  it('16. sheet snap change invalidates map size on the next animation frame', async () => {
    const h = setup();
    await flush();
    h.map.invalidateSize!.mockClear();
    rafQueue.length = 0;
    (h.root.querySelector('.sheet__handle') as HTMLElement).click();
    expect(h.app.store.getState().sheet).toBe('half');
    expect(h.map.invalidateSize).not.toHaveBeenCalled();
    const queued = rafQueue.splice(0);
    expect(queued.length).toBeGreaterThan(0);
    queued.forEach((cb) => cb(0));
    expect(h.map.invalidateSize).toHaveBeenCalled();
  });

  it('17. a now tick does not call setStations again', async () => {
    const h = setup();
    await flush();
    h.map.setStations!.mockClear();
    h.map.setUserPosition!.mockClear();
    vi.advanceTimersByTime(30000);
    expect(h.map.setStations).not.toHaveBeenCalled();
    expect(h.map.setUserPosition).not.toHaveBeenCalled();
  });

  it('18. destroy cleans up everything', async () => {
    const h = setup();
    await flush();
    h.app.destroy();
    expect(h.map.destroy).toHaveBeenCalledTimes(1);
    expect(h.geo.clearWatch).toHaveBeenCalledWith(7);
    expect(vi.getTimerCount()).toBe(0);
    const calls = h.fetchStations.mock.calls.length;
    h.win.dispatchEvent(new Event('offline'));
    h.win.dispatchEvent(new Event('online'));
    h.doc.dispatchEvent(new Event('visibilitychange'));
    expect(h.fetchStations.mock.calls.length).toBe(calls);
  });
});

describe('createApp offline cache', () => {
  it('19. valid cache is shown immediately and replaced by live data', async () => {
    const d = deferred<StationsResult>();
    const h = setup({ fetch: () => d.promise, prepare: (st) => seedCache(st) });
    const s = h.app.store.getState();
    expect(s.status).toBe('ready');
    expect(s.dataSource).toBe('cache');
    expect(rows(h)).toHaveLength(2);
    expect(banner(h).hidden).toBe(false);
    expect(banner(h).textContent).toContain(S.cachedLoading(cachedWhen()));
    expect(h.map.setStations).toHaveBeenCalled();

    d.resolve(result([stA, stB, stC]));
    await flush();
    expect(h.app.store.getState().dataSource).toBe('live');
    expect(banner(h).hidden).toBe(true);
    expect(loadCachedStations(h.storage)!.stations).toHaveLength(3);
  });

  it('20. valid cache plus failing fetch keeps cached data with stale banner', async () => {
    const h = setup({
      fetch: () => Promise.reject(fetchError('network')),
      prepare: (st) => seedCache(st),
    });
    await flush();
    const s = h.app.store.getState();
    expect(s.status).toBe('ready');
    expect(s.dataSource).toBe('cache');
    expect(s.lastError).toBe('network');
    expect(s.stations).toHaveLength(2);
    expect(banner(h).textContent).toContain(S.staleData(S.errorText('network'), cachedWhen()));
  });

  it('21. cache written by another tab is used as fallback after a failed fetch', async () => {
    const d = deferred<StationsResult>();
    const h = setup({ fetch: () => d.promise });
    expect(h.app.store.getState().status).toBe('loading');
    seedCache(h.storage);
    d.reject(fetchError('network'));
    await flush();
    const s = h.app.store.getState();
    expect(s.status).toBe('ready');
    expect(s.dataSource).toBe('cache');
    expect(s.stations.map((x) => x.id)).toEqual(['A', 'B']);
  });

  it('21b. without any cache a failed fetch ends in error', async () => {
    const h = setup({ fetch: () => Promise.reject(fetchError('network')) });
    await flush();
    expect(h.app.store.getState().status).toBe('error');
    expect(h.app.store.getState().stations).toHaveLength(0);
  });

  it('22. corrupt cache is ignored and the app starts loading', async () => {
    const d = deferred<StationsResult>();
    let h!: Harness;
    expect(() => {
      h = setup({ fetch: () => d.promise, prepare: (st) => st.map.set('tgp:stations:v1', '{bad') });
    }).not.toThrow();
    const s = h.app.store.getState();
    expect(s.status).toBe('loading');
    expect(s.dataSource).toBeNull();
    expect(s.stations).toHaveLength(0);
  });

  it('23. quota errors when saving never break the app', async () => {
    const storage = memoryStorage();
    storage.setItem.mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError');
    });
    const h = setup({ storage });
    await flush();
    const s = h.app.store.getState();
    expect(s.status).toBe('ready');
    expect(s.dataSource).toBe('live');
    expect(() => btn(h, 'Diésel').click()).not.toThrow();
    expect(h.app.store.getState().fuel).toBe('diesel');
  });

  it('24. null storage works without a cache', async () => {
    const h = setup({ storage: null });
    chooseArea(h, 'Tenerife'); // without storage every visit is a first visit
    await flush();
    const s = h.app.store.getState();
    expect(s.status).toBe('ready');
    expect(s.dataSource).toBe('live');
    expect(rows(h)).toHaveLength(2);
  });

  it('25. offline then online after starting from cache refetches', async () => {
    const h = setup({
      fetch: () => Promise.reject(fetchError('network')),
      prepare: (st) => seedCache(st),
    });
    await flush();
    // clear the error so only dataSource 'cache' can trigger the refetch
    h.fetchStations.mockImplementation(() => Promise.resolve(result([stA, stB, stC])));
    h.app.store.setState({ lastError: null });
    expect(h.app.store.getState().dataSource).toBe('cache');
    h.win.dispatchEvent(new Event('offline'));
    const calls = h.fetchStations.mock.calls.length;
    h.win.dispatchEvent(new Event('online'));
    expect(h.fetchStations.mock.calls.length).toBe(calls + 1);
    await flush();
    expect(h.app.store.getState().dataSource).toBe('live');
  });
});

describe('createApp behaviours (mutation hardening)', () => {
  const sheetBodyReplaces = (spy: { mock: { contexts: unknown[] } }) =>
    spy.mock.contexts.filter((c) => (c as Element).classList?.contains('sheet__body')).length;

  it('M1. sort toggle updates sortBy and persists it', async () => {
    const h = setup();
    await flush();
    h.geo.success(28.1, -16.7);
    expect(btn(h, S.sortNearest).disabled).toBe(false);
    btn(h, S.sortNearest).click();
    expect(h.app.store.getState().sortBy).toBe('distance');
    expect(JSON.parse(h.storage.getItem(PREFS_KEY)!).sortBy).toBe('distance');
    btn(h, S.sortCheapest).click();
    expect(h.app.store.getState().sortBy).toBe('price');
    expect(JSON.parse(h.storage.getItem(PREFS_KEY)!).sortBy).toBe('price');
  });

  it('M2. the Refresh control fetches and refreshing returns to false', async () => {
    const h = setup();
    await flush();
    const calls = h.fetchStations.mock.calls.length;
    byLabel(h, S.refresh).click();
    expect(h.fetchStations.mock.calls.length).toBe(calls + 1);
    expect(h.app.store.getState().refreshing).toBe(true);
    await flush();
    expect(h.app.store.getState().refreshing).toBe(false);
  });

  it('M3. failed refresh with stations: refreshing false, no cache fallback', async () => {
    const h = setup();
    await flush();
    expect(h.app.store.getState().dataSource).toBe('live');
    h.fetchStations.mockImplementation(() => Promise.reject(fetchError('network')));
    await h.app.refresh();
    const s = h.app.store.getState();
    expect(s.refreshing).toBe(false);
    expect(s.lastError).toBe('network');
    expect(s.dataSource).toBe('live');
  });

  it('M4. a persisting selected station stays selected after refresh', async () => {
    const h = setup();
    await flush();
    h.markerClick('A');
    h.fetchStations.mockImplementation(() => Promise.resolve(result([stA, stC])));
    await h.app.refresh();
    expect(h.app.store.getState().selectedId).toBe('A');
    expect(h.root.querySelector('h2')!.textContent).toContain('ALFA');
  });

  it('M5. selecting keeps an already raised sheet and flags the marker selected', async () => {
    const h = setup();
    await flush();
    h.app.store.setState({ sheet: 'full' });
    h.markerClick('B');
    expect(h.app.store.getState().sheet).toBe('full');
    expect(lastMarkers(h).find((m) => m.id === 'B')!.selected).toBe(true);
    expect(lastMarkers(h).find((m) => m.id === 'A')!.selected).toBe(false);
  });

  it('M6. detail distance uses the selected station, also when it has no price for the fuel', async () => {
    const h = setup();
    await flush();
    const pos = { lat: 28.1, lon: -16.7 };
    h.geo.success(pos.lat, pos.lon);
    h.markerClick('A');
    expect(h.root.querySelector('.detail-distance')!.textContent).toBe(formatDistance(haversineKm(pos, stA)));
    btn(h, S.back).click();
    h.markerClick('B');
    expect(h.root.querySelector('.detail-distance')!.textContent).toBe(formatDistance(haversineKm(pos, stB)));
    btn(h, S.back).click();
    h.markerClick('C'); // diesel only, no item in the g95 list
    expect(h.root.querySelector('h2')!.textContent).toContain('CEPSA');
    expect(h.root.querySelector('.detail-distance')!.textContent).toBe(formatDistance(haversineKm(pos, stC)));
  });

  it('M7. offline with no stations shows the no-data banner', async () => {
    const h = setup({ online: false, fetch: () => Promise.reject(fetchError('network')) });
    await flush();
    expect(h.app.store.getState().stations).toHaveLength(0);
    expect(banner(h).hidden).toBe(false);
    expect(banner(h).textContent).toContain(S.offlineNoData);
  });

  it('M8. status error alone triggers a refetch on online', async () => {
    const h = setup({ fetch: () => Promise.reject(fetchError('network')) });
    await flush();
    expect(h.app.store.getState().status).toBe('error');
    h.app.store.setState({ lastError: null });
    const calls = h.fetchStations.mock.calls.length;
    h.win.dispatchEvent(new Event('online'));
    expect(h.fetchStations.mock.calls.length).toBe(calls + 1);
    await flush();
  });

  it('M9. visibility: exactly 30 min old does not refresh, one ms more does', async () => {
    const h = setup();
    await flush();
    const base = h.fetchStations.mock.calls.length;
    vi.advanceTimersByTime(30 * 60_000);
    h.doc.dispatchEvent(new Event('visibilitychange'));
    expect(h.fetchStations.mock.calls.length).toBe(base);
    vi.advanceTimersByTime(1);
    h.doc.dispatchEvent(new Event('visibilitychange'));
    expect(h.fetchStations.mock.calls.length).toBe(base + 1);
  });

  it('M10. visibility with no data and no fetch in flight refreshes', async () => {
    const h = setup({ fetch: () => Promise.reject(fetchError('network')) });
    await flush();
    expect(h.app.store.getState().fetchedAt).toBeNull();
    expect(h.app.store.getState().refreshing).toBe(false);
    const base = h.fetchStations.mock.calls.length;
    h.doc.dispatchEvent(new Event('visibilitychange'));
    expect(h.fetchStations.mock.calls.length).toBe(base + 1);
    await flush();
  });

  it('M11. destroy removes the listeners by name, unsubscribes and is idempotent', async () => {
    const h = setup();
    await flush();
    const winSpy = vi.spyOn(h.win, 'removeEventListener');
    const docSpy = vi.spyOn(h.doc, 'removeEventListener');
    try {
      h.app.destroy();
      h.app.destroy();
      expect(winSpy.mock.calls.map((c) => c[0]).sort()).toEqual(['offline', 'online']);
      expect(docSpy.mock.calls.map((c) => c[0])).toEqual(['visibilitychange']);
      expect(h.map.destroy).toHaveBeenCalledTimes(1);
      expect(h.geo.clearWatch).toHaveBeenCalledTimes(1);

      const before = h.app.store.getState();
      h.win.dispatchEvent(new Event('offline'));
      expect(h.app.store.getState().online).toBe(before.online);
      h.win.dispatchEvent(new Event('online'));
      h.doc.dispatchEvent(new Event('visibilitychange'));

      // unsubscribed: a sheet change after destroy queues no animation frame and does not render
      rafQueue.length = 0;
      h.map.setStations!.mockClear();
      h.app.store.setState({ sheet: 'full', fuel: 'diesel' });
      expect(rafQueue).toHaveLength(0);
      expect(h.map.setStations).not.toHaveBeenCalled();
    } finally {
      winSpy.mockRestore();
      docSpy.mockRestore();
    }
  });

  it('M12. a pending animation frame after destroy does not invalidate the map', async () => {
    const h = setup();
    await flush();
    h.map.invalidateSize!.mockClear();
    rafQueue.length = 0;
    (h.root.querySelector('.sheet__handle') as HTMLElement).click();
    expect(rafQueue.length).toBeGreaterThan(0);
    h.app.destroy();
    rafQueue.splice(0).forEach((cb) => cb(0));
    expect(h.map.invalidateSize).not.toHaveBeenCalled();
  });

  it('M13. a fetch that resolves after destroy is ignored', async () => {
    const d = deferred<StationsResult>();
    const h = setup({ fetch: () => d.promise });
    h.app.destroy();
    d.resolve(result([stA, stB, stC]));
    await flush();
    const s = h.app.store.getState();
    expect(s.status).toBe('loading');
    expect(s.stations).toHaveLength(0);
    expect(loadCachedStations(h.storage)).toBeNull();
  });

  it('M14. a fetch that fails after destroy is ignored', async () => {
    const d = deferred<StationsResult>();
    const h = setup({ fetch: () => d.promise });
    h.app.destroy();
    d.reject(fetchError('network'));
    await flush();
    const s = h.app.store.getState();
    expect(s.lastError).toBeNull();
    expect(s.status).toBe('loading');
    expect(s.refreshing).toBe(true);
  });

  it('M15. geo updates after destroy are ignored and render is inert', async () => {
    const h = setup();
    await flush();
    h.geo.error(1);
    expect(h.app.store.getState().geo.status).toBe('denied');
    h.app.destroy();
    h.geo.success(28.1, -16.7);
    expect(h.app.store.getState().geo.status).toBe('denied');
    expect(h.map.focus).not.toHaveBeenCalled();
    // Locate after destroy would set a notice and render; render must be a no-op
    byLabel(h, S.locate).click();
    expect(banner(h).textContent ?? '').not.toContain(S.locationDeniedHelp);
  });

  it('M16. focus bounds: outside fixes do not focus, the first inside one does, once', async () => {
    const h = setup();
    await flush();
    h.geo.success(28.2, -15.5); // east of the bounds
    h.geo.success(28.2, -17.5); // west of the bounds
    h.geo.success(27.5, -16.5); // south
    h.geo.success(29.0, -16.5); // north
    expect(h.map.focus).not.toHaveBeenCalled();
    h.geo.success(28.2, -16.5);
    expect(h.map.focus).toHaveBeenCalledTimes(1);
    expect(h.map.focus).toHaveBeenCalledWith({ lat: 28.2, lon: -16.5 }, 13);
    h.geo.success(28.3, -16.4);
    expect(h.map.focus).toHaveBeenCalledTimes(1);
  });

  it('M17. setUserPosition call semantics', async () => {
    const h = setup();
    await flush();
    expect(h.map.setUserPosition).not.toHaveBeenCalled();
    h.geo.error(1);
    expect(h.map.setUserPosition).not.toHaveBeenCalled();
    h.geo.success(28.1, -16.7, 20);
    expect(h.map.setUserPosition).toHaveBeenCalledTimes(1);
    expect(h.map.setUserPosition).toHaveBeenLastCalledWith({ lat: 28.1, lon: -16.7 }, 20);
    // new object, identical coordinates and accuracy -> no call
    h.geo.success(28.1, -16.7, 20);
    expect(h.map.setUserPosition).toHaveBeenCalledTimes(1);
    // same position, different accuracy
    h.geo.success(28.1, -16.7, 35);
    expect(h.map.setUserPosition).toHaveBeenCalledTimes(2);
    expect(h.map.setUserPosition).toHaveBeenLastCalledWith({ lat: 28.1, lon: -16.7 }, 35);
    // only lon changes
    h.geo.success(28.1, -16.6, 35);
    expect(h.map.setUserPosition).toHaveBeenCalledTimes(3);
    // only lat changes
    h.geo.success(28.2, -16.6, 35);
    expect(h.map.setUserPosition).toHaveBeenCalledTimes(4);
    // position and accuracy both change
    h.geo.success(28.3, -16.5, 50);
    expect(h.map.setUserPosition).toHaveBeenCalledTimes(5);
    // same accuracy, different position
    h.geo.success(28.25, -16.5, 50);
    expect(h.map.setUserPosition).toHaveBeenCalledTimes(6);
  });

  it('M18. losing the position clears the user marker', async () => {
    const h = setup();
    await flush();
    h.geo.success(28.1, -16.7, 20);
    h.map.setUserPosition!.mockClear();
    h.app.store.setState({ geo: { status: 'denied', position: null, accuracyM: null } });
    expect(h.map.setUserPosition).toHaveBeenCalledTimes(1);
    expect(h.map.setUserPosition).toHaveBeenCalledWith(null, null);
  });

  it('M19. list/detail are mounted only when switching, and frames only on sheet changes', async () => {
    const h = setup();
    await flush();
    const spy = vi.spyOn(Element.prototype, 'replaceChildren');
    try {
      vi.advanceTimersByTime(30000); // list stays mounted
      expect(sheetBodyReplaces(spy)).toBe(0);
      h.markerClick('B');
      expect(sheetBodyReplaces(spy)).toBe(1);
      vi.advanceTimersByTime(30000); // detail stays mounted
      expect(sheetBodyReplaces(spy)).toBe(1);
      btn(h, S.back).click();
      expect(sheetBodyReplaces(spy)).toBe(2);
      vi.advanceTimersByTime(30000);
      expect(sheetBodyReplaces(spy)).toBe(2);
    } finally {
      spy.mockRestore();
    }
    rafQueue.length = 0;
    vi.advanceTimersByTime(30000);
    expect(rafQueue).toHaveLength(0);
  });
});

describe('user marker follows position appearing or disappearing', () => {
  it('M18b. position gone or back with the same accuracy still updates the marker', async () => {
    const h = setup();
    await flush();
    h.geo.success(28.1, -16.7, 20);
    h.map.setUserPosition!.mockClear();
    h.app.store.setState({ geo: { status: 'denied', position: null, accuracyM: 20 } });
    expect(h.map.setUserPosition).toHaveBeenCalledTimes(1);
    expect(h.map.setUserPosition).toHaveBeenLastCalledWith(null, 20);
    h.app.store.setState({ geo: { status: 'ok', position: { lat: 28.1, lon: -16.7 }, accuracyM: 20 } });
    expect(h.map.setUserPosition).toHaveBeenCalledTimes(2);
    expect(h.map.setUserPosition).toHaveBeenLastCalledWith({ lat: 28.1, lon: -16.7 }, 20);
  });
});

describe('Addendum B: map container and panel-aware inset', () => {
  let heightSpy: ReturnType<typeof vi.spyOn> | null = null;
  let restoreMatchMedia: (() => void) | null = null;

  // The B5 insets are the phone-sized ones: pin the viewport narrow.
  beforeEach(() => {
    restoreMatchMedia = replaceMatchMedia(narrowMatchMedia);
  });

  afterEach(() => {
    heightSpy?.mockRestore();
    heightSpy = null;
    restoreMatchMedia?.();
    restoreMatchMedia = null;
  });

  type MapOpts = { bottomInset?: () => number; storage?: unknown };
  const optsOf = (h: Harness) => h.createMapView.mock.calls[0]![1] as MapOpts | undefined;

  it('B2. createMapView receives the injected storage object as opts.storage (identity)', () => {
    const h = setup();
    expect(optsOf(h)!.storage).toBe(h.storage);
    expect(optsOf(h)!.storage).not.toBeNull();
  });

  it('B2. createMapView receives null as opts.storage when deps.storage is null', () => {
    const h = setup({ storage: null });
    expect(optsOf(h)!.storage).toBeNull();
  });

  it('B1. createMapView receives the map container already connected as a child of root', () => {
    const h = setup();
    expect(h.createMapView).toHaveBeenCalledTimes(1);
    const el = h.createMapView.mock.calls[0]![0] as HTMLElement;
    expect(el.classList.contains('map')).toBe(true);
    expect(h.mapContainerState.connectedUnderRoot).toBe(true);
  });

  it('B1. root children start in the order map, top-bar, controls, sheet', () => {
    const h = setup();
    const kids = Array.from(h.root.children);
    expect(kids[0]!.classList.contains('map')).toBe(true);
    expect(kids[1]!.classList.contains('top-bar')).toBe(true);
    expect(kids[2]!.classList.contains('controls')).toBe(true);
    expect(kids[3]!.classList.contains('sheet')).toBe(true);
  });

  it('B5. createMapView gets a bottomInset callback that follows the current sheet snap', async () => {
    heightSpy = vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(800);
    const h = setup();
    await flush();
    const opts = optsOf(h);
    expect(typeof opts?.bottomInset).toBe('function');
    expect(opts!.bottomInset!()).toBe(148);
    h.app.store.setState({ sheet: 'half' });
    expect(opts!.bottomInset!()).toBe(400);
    h.app.store.setState({ sheet: 'full' });
    expect(opts!.bottomInset!()).toBe(400);
    h.app.store.setState({ sheet: 'peek' });
    expect(opts!.bottomInset!()).toBe(148);
  });

  it('B5. bottomInset is already 148 for the initial peek state', () => {
    const h = setup();
    expect(optsOf(h)!.bottomInset!()).toBe(148);
  });

  it('B5. selecting from peek focuses after the snap change (inset already the half value)', async () => {
    heightSpy = vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(800);
    const h = setup();
    await flush();
    const insets: number[] = [];
    h.map.focus!.mockImplementation(() => {
      insets.push(optsOf(h)!.bottomInset!());
    });
    h.markerClick('B');
    expect(h.map.focus).toHaveBeenCalledTimes(1);
    expect(insets).toEqual([400]);
    expect(h.root.querySelector('.sheet')!.classList.contains('sheet--half')).toBe(true);
  });
});

describe('search box wiring', () => {
  const sg1 = makeStation({ id: 'g1', address: 'AV 1', postalCode: '38000', brand: 'ALFA', municipality: 'Güímar', locality: 'GÜÍMAR', lat: 28.1, lon: -16.7, prices: { g95: 1.5, diesel: 1.6 } });
  const sg2 = makeStation({ id: 'g2', address: 'AV 1', postalCode: '38000', brand: 'BETA', municipality: 'La Laguna', locality: 'LA LAGUNA', lat: 28.3, lon: -16.4, prices: { g95: 1.4, diesel: 1.7 } });
  const sg3 = makeStation({ id: 'g3', address: 'AV 1', postalCode: '38000', brand: 'CEPSA', municipality: 'Adeje', locality: 'ADEJE', lat: 28.2, lon: -16.5, prices: { g95: 1.6, diesel: 1.3 } });
  const idByBrand: Record<string, string> = { ALFA: 'g1', BETA: 'g2', CEPSA: 'g3' };

  const setupSearch = (opts: Parameters<typeof setup>[0] = {}) =>
    setup({ fetch: () => Promise.resolve(result([sg1, sg2, sg3])), ...opts });
  const input = (h: Harness) => h.root.querySelector('.list-search__input') as HTMLInputElement;
  const type = (h: Harness, value: string) => {
    const i = input(h);
    i.value = value;
    i.dispatchEvent(new Event('input', { bubbles: true }));
  };
  const rowIds = (h: Harness) =>
    rows(h).map((r) => idByBrand[r.querySelector('.station-row__brand')!.textContent!]!);
  const markerIds = (h: Harness) => lastMarkers(h).map((m) => m.id);
  const query = (h: Harness) => (h.app.store.getState() as unknown as { query: string }).query;

  it('S1. typing sets the query and shrinks rows to the matches', async () => {
    const h = setupSearch();
    await flush();
    expect(rowIds(h)).toEqual(['g2', 'g1', 'g3']);
    type(h, 'cepsa');
    expect(query(h)).toBe('cepsa');
    expect(rowIds(h)).toEqual(['g3']);
    expect(input(h).value).toBe('cepsa');
  });

  it('S2. map markers have the same ids in the same order as the rows: before, typed, cleared', async () => {
    const h = setupSearch();
    await flush();
    expect(markerIds(h)).toEqual(rowIds(h));
    expect(markerIds(h)).toEqual(['g2', 'g1', 'g3']);
    type(h, 'a e');
    expect(rowIds(h)).toEqual(['g2', 'g3']);
    expect(markerIds(h)).toEqual(rowIds(h));
    type(h, '');
    expect(query(h)).toBe('');
    expect(rowIds(h)).toEqual(['g2', 'g1', 'g3']);
    expect(markerIds(h)).toEqual(rowIds(h));
  });

  it('S3. a query change alone re-sends the markers', async () => {
    const h = setupSearch();
    await flush();
    const before = h.map.setStations!.mock.calls.length;
    type(h, 'beta');
    expect(h.map.setStations!.mock.calls.length).toBe(before + 1);
    expect(markerIds(h)).toEqual(['g2']);
  });

  it('S4. an accented station matches an accent-less, upper-case query', async () => {
    const h = setupSearch();
    await flush();
    type(h, 'GUIMAR');
    expect(rowIds(h)).toEqual(['g1']);
    expect(markerIds(h)).toEqual(['g1']);
  });

  it('S5. focusing the search at peek raises the sheet to half', async () => {
    const h = setupSearch();
    await flush();
    expect(h.app.store.getState().sheet).toBe('peek');
    input(h).dispatchEvent(new Event('focus'));
    expect(h.app.store.getState().sheet).toBe('half');
  });

  it.each(['half', 'full'] as const)('S6. focusing the search at %s leaves the sheet unchanged', async (sheet) => {
    const h = setupSearch();
    await flush();
    h.app.store.setState({ sheet });
    input(h).dispatchEvent(new Event('focus'));
    expect(h.app.store.getState().sheet).toBe(sheet);
  });

  it('S7. the query is not persisted nor restored by a new app instance', async () => {
    const storage = memoryStorage();
    const h = setupSearch({ storage });
    await flush();
    h.storage.setItem.mockClear();
    type(h, 'cepsa');
    expect(h.storage.setItem).not.toHaveBeenCalled();
    btn(h, 'Diésel').click();
    for (const v of storage.map.values()) expect(v).not.toContain('cepsa');
    h.app.destroy();
    h.root.remove();
    const h2 = setupSearch({ storage });
    await flush();
    expect(query(h2)).toBe('');
    expect(input(h2).value).toBe('');
    expect(rows(h2)).toHaveLength(3);
  });

  it('S8. changing fuel keeps the query and re-filters list and map', async () => {
    const h = setupSearch();
    await flush();
    type(h, 'a');
    expect(rowIds(h)).toEqual(['g2', 'g1', 'g3']);
    type(h, 'cepsa');
    btn(h, 'Diésel').click();
    expect(h.app.store.getState().fuel).toBe('diesel');
    expect(query(h)).toBe('cepsa');
    expect(input(h).value).toBe('cepsa');
    expect(rowIds(h)).toEqual(['g3']);
    expect(markerIds(h)).toEqual(['g3']);
    type(h, 'beta');
    expect(rowIds(h)).toEqual(['g2']);
    expect(markerIds(h)).toEqual(['g2']);
  });

  it('S9. selecting a station then going back shows the list with the query kept', async () => {
    const h = setupSearch();
    await flush();
    type(h, 'cepsa');
    (rows(h)[0] as HTMLElement).click();
    expect(h.app.store.getState().selectedId).toBe('g3');
    expect(h.root.querySelector('h2')!.textContent).toContain('CEPSA');
    btn(h, S.back).click();
    expect(query(h)).toBe('cepsa');
    expect(input(h).value).toBe('cepsa');
    expect(rowIds(h)).toEqual(['g3']);
    expect(markerIds(h)).toEqual(['g3']);
  });

  it('S10. refresh keeps the query', async () => {
    const h = setupSearch();
    await flush();
    type(h, 'cepsa');
    await h.app.refresh();
    await flush();
    expect(query(h)).toBe('cepsa');
    expect(input(h).value).toBe('cepsa');
    expect(rowIds(h)).toEqual(['g3']);
    expect(markerIds(h)).toEqual(['g3']);
  });

  it('S11. a query matching nothing shows the no-match message and sends no markers', async () => {
    const h = setupSearch();
    await flush();
    type(h, 'zzz');
    expect(rows(h)).toHaveLength(0);
    expect(h.root.querySelector('.list-state')?.textContent).toContain('Ninguna gasolinera coincide con «zzz».');
    expect(lastMarkers(h)).toEqual([]);
  });
});

describe('createApp persisted preferences', () => {
  const prefsOf = (h: Harness) => {
    const s = h.app.store.getState();
    return { fuel: s.fuel, sortBy: s.sortBy };
  };
  const withPrefs = (raw: string) => (st: ReturnType<typeof memoryStorage>) => st.setItem(PREFS_KEY, raw);

  it('P1. fuel and sort survive an app restart on the same storage', async () => {
    const first = setup();
    await flush();
    first.geo.success(28.1, -16.7);
    btn(first, 'Diésel').click();
    btn(first, S.sortCheapest).click();
    first.app.destroy();
    first.root.remove();

    const second = setup({ storage: first.storage });
    expect(prefsOf(second)).toEqual({ fuel: 'diesel', sortBy: 'price' });
    second.app.destroy();
    second.root.remove();

    const third = setup({ storage: first.storage });
    await flush();
    third.geo.success(28.1, -16.7);
    btn(third, S.sortNearest).click();
    third.app.destroy();
    third.root.remove();

    const fourth = setup({ storage: first.storage });
    expect(prefsOf(fourth)).toEqual({ fuel: 'diesel', sortBy: 'distance' });
  });

  it('P2. invalid stored values fall back to the defaults', () => {
    const fresh = setup();
    const defaults = prefsOf(fresh);
    fresh.app.destroy();
    fresh.root.remove();
    const h = setup({ prepare: withPrefs(JSON.stringify({ fuel: 'kerosene', sortBy: 'sideways' })) });
    expect(prefsOf(h)).toEqual(defaults);
  });

  it('P3. a partially stale record keeps the valid field only', () => {
    const fresh = setup();
    const defaults = prefsOf(fresh);
    fresh.app.destroy();
    fresh.root.remove();
    const h = setup({ prepare: withPrefs(JSON.stringify({ fuel: 'diesel', sortBy: 42 })) });
    expect(prefsOf(h)).toEqual({ fuel: 'diesel', sortBy: defaults.sortBy });
  });

  it.each(['{oops', 'null', '[]', '"x"'])('P4. stored %s yields defaults and the app becomes ready', async (raw) => {
    const fresh = setup();
    const defaults = prefsOf(fresh);
    fresh.app.destroy();
    fresh.root.remove();
    const h = setup({ prepare: withPrefs(raw) });
    expect(prefsOf(h)).toEqual(defaults);
    await flush();
    expect(h.app.store.getState().status).toBe('ready');
  });

  it('P5. a throwing getItem starts with defaults and reaches ready', async () => {
    const fresh = setup();
    const defaults = prefsOf(fresh);
    fresh.app.destroy();
    fresh.root.remove();
    const storage = memoryStorage();
    storage.getItem = () => {
      throw new DOMException('denied', 'SecurityError');
    };
    const h = setup({ storage });
    expect(prefsOf(h)).toEqual(defaults);
    chooseArea(h, 'Tenerife'); // unreadable storage: a first visit
    await flush();
    expect(h.app.store.getState().status).toBe('ready');
  });

  it('P6. stored distance sort without a position does not crash and lists by price', async () => {
    const h = setup({ prepare: withPrefs(JSON.stringify({ fuel: 'g95', sortBy: 'distance' })) });
    await flush();
    expect(h.app.store.getState().status).toBe('ready');
    expect(h.app.store.getState().geo.position).toBeNull();
    expect(btn(h, S.sortNearest).disabled).toBe(true);
    expect(rows(h)).toHaveLength(2);
    expect(rows(h)[0]!.textContent).toContain('BETA');
    expect(rows(h)[1]!.textContent).toContain('ALFA');
  });

  it('P7. null storage: clicking fuel and sort tab does not throw', async () => {
    const h = setup({ storage: null });
    chooseArea(h, 'Tenerife'); // without storage every visit is a first visit
    await flush();
    h.geo.success(28.1, -16.7);
    expect(() => {
      btn(h, 'Diésel').click();
      btn(h, S.sortCheapest).click();
      btn(h, S.sortNearest).click();
    }).not.toThrow();
    expect(prefsOf(h)).toEqual({ fuel: 'diesel', sortBy: 'distance' });
  });
});

describe('createApp favorites', () => {
  const FAV_KEY = 'tgp:favorites:v1';
  const withFavs = (raw: string, prefs?: string) => (st: ReturnType<typeof memoryStorage>) => {
    st.setItem(FAV_KEY, raw);
    if (prefs !== undefined) st.setItem(PREFS_KEY, prefs);
  };
  const favBtns = (h: Harness) => Array.from(h.root.querySelectorAll<HTMLButtonElement>('.station-item .fav-btn'));
  const favBtnOf = (h: Harness, brand: string) => {
    const li = Array.from(h.root.querySelectorAll('.station-item')).find((i) => i.textContent?.includes(brand));
    return li?.querySelector('.fav-btn') as HTMLButtonElement;
  };
  const rowText = (h: Harness) => rows(h).map((r) => r.textContent ?? '');
  const markerIds = (h: Harness) => lastMarkers(h).map((m) => m.id);
  const storedPrefs = (h: Harness) => JSON.parse(h.storage.map.get(PREFS_KEY) as string) as Record<string, unknown>;

  it('F1. clicking a star persists the id; clicking again removes it and persists []', async () => {
    const h = setup();
    await flush();
    favBtnOf(h, 'BETA').click();
    expect(h.app.store.getState().favorites).toEqual(['B']);
    expect(h.storage.map.get(FAV_KEY)).toBe('["B"]');
    expect(favBtnOf(h, 'BETA').textContent).toBe('★');
    expect(favBtnOf(h, 'ALFA').textContent).toBe('☆');
    favBtnOf(h, 'BETA').click();
    expect(h.app.store.getState().favorites).toEqual([]);
    expect(h.storage.map.get(FAV_KEY)).toBe('[]');
    expect(favBtnOf(h, 'BETA').textContent).toBe('☆');
  });

  it('F2. pre-seeded favorites load into state and show a filled star', async () => {
    const h = setup({ prepare: withFavs('["A"]') });
    expect(h.app.store.getState().favorites).toEqual(['A']);
    await flush();
    expect(favBtnOf(h, 'ALFA').textContent).toBe('★');
    expect(favBtnOf(h, 'ALFA').getAttribute('aria-pressed')).toBe('true');
    expect(favBtnOf(h, 'BETA').textContent).toBe('☆');
  });

  it.each(['{not json', '{"a":1}'])('F3. corrupt favorites %s start empty without throwing', async (raw) => {
    let h!: Harness;
    expect(() => {
      h = setup({ prepare: withFavs(raw) });
    }).not.toThrow();
    expect(h.app.store.getState().favorites).toEqual([]);
    await flush();
    expect(h.app.store.getState().status).toBe('ready');
    expect(rows(h)).toHaveLength(2);
    expect(favBtns(h).every((b) => b.textContent === '☆')).toBe(true);
  });

  it('F4. Favoritas shows only favorites on list and map and persists scope; Todas restores', async () => {
    const h = setup({ prepare: withFavs('["A"]') });
    await flush();
    btn(h, S.scopeFavorites).click();
    expect(h.app.store.getState().scope).toBe('favorites');
    expect(rows(h)).toHaveLength(1);
    expect(rows(h)[0]!.textContent).toContain('ALFA');
    expect(markerIds(h)).toEqual(['A']);
    expect(storedPrefs(h).scope).toBe('favorites');
    expect(btn(h, S.scopeFavorites).getAttribute('aria-pressed')).toBe('true');
    btn(h, S.scopeAll).click();
    expect(rows(h)).toHaveLength(2);
    expect(markerIds(h).sort()).toEqual(['A', 'B']);
    expect(storedPrefs(h).scope).toBe('all');
  });

  it('F5. stored favorites scope with favorites starts filtered and pressed', async () => {
    const h = setup({
      prepare: withFavs('["B"]', JSON.stringify({ fuel: 'g95', sortBy: 'price', scope: 'favorites' })),
    });
    expect(h.app.store.getState().scope).toBe('favorites');
    await flush();
    expect(btn(h, S.scopeFavorites).getAttribute('aria-pressed')).toBe('true');
    expect(btn(h, S.scopeAll).getAttribute('aria-pressed')).toBe('false');
    expect(rows(h)).toHaveLength(1);
    expect(rows(h)[0]!.textContent).toContain('BETA');
  });

  it('F6. an invalid stored scope falls back to all', async () => {
    const h = setup({ prepare: withFavs('["B"]', JSON.stringify({ scope: 'bogus' })) });
    expect(h.app.store.getState().scope).toBe('all');
    await flush();
    expect(rows(h)).toHaveLength(2);
  });

  it('F7. favorites scope with none shows the no-favorites message and no pins', async () => {
    const h = setup();
    await flush();
    btn(h, S.scopeFavorites).click();
    expect(rows(h)).toHaveLength(0);
    expect(h.root.querySelector('.list-state')?.textContent).toContain(S.noFavorites);
    expect(lastMarkers(h)).toEqual([]);
  });

  it('F8. un-starring the last favorite in favorites scope shows the empty state and removes the pin', async () => {
    const h = setup({ prepare: withFavs('["A"]', JSON.stringify({ scope: 'favorites' })) });
    await flush();
    expect(markerIds(h)).toEqual(['A']);
    favBtnOf(h, 'ALFA').click();
    expect(rows(h)).toHaveLength(0);
    expect(h.root.querySelector('.list-state')?.textContent).toContain(S.noFavorites);
    expect(lastMarkers(h)).toEqual([]);
    expect(h.storage.map.get(FAV_KEY)).toBe('[]');
  });

  it('F9. toggling a favorite alone re-sends the markers in favorites scope', async () => {
    const h = setup({ prepare: withFavs('["A"]', JSON.stringify({ scope: 'favorites' })) });
    await flush();
    favBtnOf(h, 'ALFA').click();
    // re-star is impossible from an empty list; star via store-visible path instead
    expect(markerIds(h)).toEqual([]);
    btn(h, S.scopeAll).click();
    favBtnOf(h, 'BETA').click();
    btn(h, S.scopeFavorites).click();
    expect(markerIds(h)).toEqual(['B']);
  });

  it('F10. sort toggle works within favorites scope', async () => {
    const h = setup({ prepare: withFavs('["A","B"]', JSON.stringify({ fuel: 'g95', sortBy: 'price', scope: 'favorites' })) });
    await flush();
    h.geo.success(28.1, -16.7);
    expect(btn(h, S.scopeFavorites).getAttribute('aria-pressed')).toBe('true');
    expect(rowText(h)[0]).toContain('BETA');
    expect(rowText(h)[1]).toContain('ALFA');
    btn(h, S.sortNearest).click();
    expect(rowText(h)).toHaveLength(2);
    expect(rowText(h)[0]).toContain('ALFA');
    expect(rowText(h)[1]).toContain('BETA');
    btn(h, S.sortCheapest).click();
    expect(rowText(h)[0]).toContain('BETA');
  });

  it('F11. detail star reflects state, toggles and persists; list shows the same state after Back', async () => {
    const h = setup({ prepare: withFavs('["A"]') });
    await flush();
    const rowB = rows(h).find((r) => r.textContent?.includes('BETA')) as HTMLElement;
    rowB.click();
    await flush();
    const star = () => h.root.querySelector('.fav-btn--detail') as HTMLButtonElement;
    expect(star().textContent).toBe('☆');
    expect(star().getAttribute('aria-pressed')).toBe('false');
    star().click();
    expect(star().textContent).toBe('★');
    expect(star().getAttribute('aria-pressed')).toBe('true');
    expect(h.app.store.getState().favorites).toEqual(['A', 'B']);
    expect(h.storage.map.get(FAV_KEY)).toBe('["A","B"]');
    (h.root.querySelector('.back-btn') as HTMLButtonElement).click();
    await flush();
    expect(favBtnOf(h, 'BETA').textContent).toBe('★');
  });

  it('F12. un-starring from detail in favorites scope keeps detail open; after Back the station is gone', async () => {
    const h = setup({ prepare: withFavs('["A","B"]', JSON.stringify({ scope: 'favorites' })) });
    await flush();
    (rows(h).find((r) => r.textContent?.includes('ALFA')) as HTMLElement).click();
    await flush();
    const star = () => h.root.querySelector('.fav-btn--detail') as HTMLButtonElement;
    star().click();
    expect(h.app.store.getState().selectedId).toBe('A');
    expect(star()).not.toBeNull();
    expect(star().textContent).toBe('☆');
    (h.root.querySelector('.back-btn') as HTMLButtonElement).click();
    await flush();
    expect(rows(h)).toHaveLength(1);
    expect(rows(h)[0]!.textContent).toContain('BETA');
    expect(markerIds(h)).toEqual(['B']);
  });

  it('F13. null storage: starring and scope switching do not throw', async () => {
    const h = setup({ storage: null });
    chooseArea(h, 'Tenerife'); // without storage every visit is a first visit
    await flush();
    expect(() => {
      favBtnOf(h, 'ALFA').click();
      btn(h, S.scopeFavorites).click();
    }).not.toThrow();
    expect(h.app.store.getState().favorites).toEqual(['A']);
    expect(rows(h)).toHaveLength(1);
  });
});
