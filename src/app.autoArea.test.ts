import { describe, expect, it, vi } from 'vitest';
import { fetchStations as fetchFromApi, stationsUrl } from './data/api';
import { areaById, SPAIN_BOUNDS, type AreaId } from './data/areas';
import { PREFS_KEY } from './state/preferences';
import { CACHE_KEY, loadCachedStations } from './state/stationCache';
import { S } from './ui/strings';
import {
  areaDialog, areaLabel, banner, byLabel, chooseArea, fetchError, flush, isAreaDialogOpen, lastMarkers, pendingFetch,
  result, returnToApp, seedCache, setup, setVisible, stA, stB, stC, useAppHarness,
  type FetchStations, type Harness, type MemoryStorage, type SetupOptions,
} from './test/appHarness';
import { makeStation } from './test/factories';
import type { AppState, Station } from './types';

useAppHarness();

type Pos = readonly [lat: number, lon: number];
const TENERIFE: Pos = [28.4636, -16.2518];
const MADRID: Pos = [40.4168, -3.7038];
const SEVILLA: Pos = [37.3891, -5.9845];
const PARIS: Pos = [48.86, 2.35];
const FARO: Pos = [37.02, -7.93];
const ELVAS: Pos = [38.88, -7.16];
// Near the border of Madrid: both are inside its rectangle of bounds.
const AZUQUECA: Pos = [40.56, -3.27];
const SESENA: Pos = [40.1, -3.7];

const DENIED = 1;
const UNAVAILABLE = 2;
const MINUTE = 60_000;

const stM = makeStation({ id: 'M', brand: 'MADRID UNO', lat: 40.4, lon: -3.7, prices: { g95: 1.7 } });
const stN = makeStation({ id: 'N', brand: 'MADRID DOS', lat: 40.5, lon: -3.6, prices: { g95: 1.6 } });
const stX = makeStation({ id: 'X', brand: 'OTRA', lat: 40, lon: -4, prices: { g95: 1.5 } });
const STATIONS: Partial<Record<AreaId, Station[]>> = { tenerife: [stA, stB, stC], '28': [stM, stN] };
const byArea: FetchStations = (area) => Promise.resolve(result(STATIONS[area] ?? [stX]));

const latLon = ([lat, lon]: Pos) => ({ lat, lon });
const state = (h: Harness): AppState => h.app.store.getState();
const ids = (h: Harness) => state(h).stations.map((s) => s.id);
const listText = (h: Harness) => h.root.querySelector('.list-state')?.textContent ?? '';
const searchInput = (h: Harness) => h.root.querySelector('.list-search__input') as HTMLInputElement;
const requestedAreas = (h: Harness) => h.fetchStations.mock.calls.map((c) => c[0]);
const storedPrefs = (h: Harness) => JSON.parse(h.storage.map.get(PREFS_KEY) ?? '{}') as Record<string, unknown>;
const seedPrefs = (prefs: object) => (st: MemoryStorage) => {
  st.map.set(PREFS_KEY, JSON.stringify(prefs));
};
const fix = (h: Harness, pos: Pos, acc?: number | null) => h.geo.success(pos[0], pos[1], acc);
const goOffline = (h: Harness) => h.win.dispatchEvent(new Event('offline'));
const goOnline = (h: Harness) => h.win.dispatchEvent(new Event('online'));
const locate = (h: Harness) => byLabel(h, S.locate).click();
const openList = (h: Harness) => {
  (h.root.querySelector('.area-btn') as HTMLButtonElement).click();
  expect(isAreaDialogOpen(h), 'the area list is open').toBe(true);
};
const closeList = (h: Harness) => {
  expect(isAreaDialogOpen(h), 'the area list is open').toBe(true);
  (areaDialog(h)!.querySelector('.area-picker-close') as HTMLButtonElement).click();
  expect(isAreaDialogOpen(h), 'the area list is closed').toBe(false);
};
const closeListWithEscape = (h: Harness) => {
  // What the browser does on Escape: the event, then the dialog closes itself.
  areaDialog(h)!.dispatchEvent(new Event('cancel', { cancelable: true }));
  areaDialog(h)!.removeAttribute('open');
};
const autoButton = (h: Harness) => areaDialog(h)!.querySelector<HTMLButtonElement>('.area-auto');
const chooseAuto = (h: Harness) => {
  if (!isAreaDialogOpen(h)) openList(h);
  expect(autoButton(h), 'the list offers the automatic mode').not.toBeNull();
  autoButton(h)!.click();
};
const switchedTo = (name: string) => `Zona según tu ubicación: ${name}.`;

/** Starts with a saved area and waits until its prices are shown. */
async function started(area: AreaId, areaMode: 'auto' | 'fixed', opts: SetupOptions = {}): Promise<Harness> {
  const h = setup({ fetch: byArea, prepare: seedPrefs({ area, areaMode }), ...opts });
  await flush();
  return h;
}
const autoTenerife = (opts?: SetupOptions) => started('tenerife', 'auto', opts);
const fixedTenerife = (opts?: SetupOptions) => started('tenerife', 'fixed', opts);
const newUser = (opts: SetupOptions = {}) => setup({ fetch: byArea, seedArea: false, ...opts });

/** One automatic switch from Tenerife to Madrid, with its prices loaded. */
async function expectSwitchedToMadrid(h: Harness): Promise<void> {
  expect(state(h)).toMatchObject({ area: '28', areaMode: 'auto' });
  expect(storedPrefs(h)).toMatchObject({ area: '28', areaMode: 'auto' });
  expect(areaLabel(h)).toBe('Madrid');
  await flush();
  expect(requestedAreas(h).filter((a) => a === '28')).toHaveLength(1);
  expect(ids(h)).toEqual(['M', 'N']);
  expect(state(h).status).toBe('ready');
  expect(h.map.fitArea).not.toHaveBeenCalled();
}

/** Tenerife and its prices are still there, and nothing was asked, moved or said. */
async function expectTenerifeKept(h: Harness): Promise<void> {
  await flush();
  expect(state(h).area).toBe('tenerife');
  expect(areaLabel(h)).toBe('Tenerife');
  expect(ids(h)).toEqual(['A', 'B', 'C']);
  expect(requestedAreas(h)).toEqual(['tenerife']);
  expect(h.map.fitArea).not.toHaveBeenCalled();
  expect(banner(h).textContent).not.toContain('Zona según');
}

describe('automatic: a fix in another area', () => {
  it('the first fix in Madrid switches to it, once, and goes straight to the user', async () => {
    const h = await autoTenerife();
    fix(h, MADRID);
    await expectSwitchedToMadrid(h);
    expect(requestedAreas(h)).toEqual(['tenerife', '28']);
    expect(h.map.focus.mock.calls).toEqual([[latLon(MADRID), 13]]);
    expect(lastMarkers(h).map((m) => m.id)).toEqual(['M', 'N']); // nearest first

    // Later fixes neither move the map nor change the area.
    fix(h, SEVILLA);
    fix(h, [40.45, -3.69]);
    fix(h, TENERIFE);
    await flush();
    expect(state(h).area).toBe('28');
    expect(requestedAreas(h)).toEqual(['tenerife', '28']);
    expect(h.map.focus).toHaveBeenCalledTimes(1);
  });

  it('shows the notice for 6 seconds', async () => {
    const h = await autoTenerife();
    fix(h, MADRID);
    expect(banner(h).hidden).toBe(false);
    expect(banner(h).textContent).toBe('Zona según tu ubicación: Madrid.');
    await vi.advanceTimersByTimeAsync(5_999);
    expect(banner(h).textContent).toBe('Zona según tu ubicación: Madrid.');
    await vi.advanceTimersByTimeAsync(1);
    expect(banner(h).hidden).toBe(true);
  });

  it('clears the search and closes the open station', async () => {
    const h = await autoTenerife();
    searchInput(h).value = 'alfa';
    searchInput(h).dispatchEvent(new Event('input', { bubbles: true }));
    h.markerClick('A');
    expect(state(h)).toMatchObject({ selectedId: 'A', query: 'alfa' });
    expect(h.root.querySelector('.station-list-wrap')).toBeNull(); // the station is shown
    fix(h, MADRID);
    expect(state(h)).toMatchObject({ area: '28', selectedId: null, query: '' });
    expect(h.root.querySelector('.station-list-wrap')).not.toBeNull();
    expect(searchInput(h).value).toBe('');
  });

  it('a fix with unknown accuracy counts', async () => {
    const h = await autoTenerife();
    fix(h, MADRID, null);
    await expectSwitchedToMadrid(h);
  });
});

describe('automatic: a fix inside the current area', () => {
  it('centres the map once, and changes, asks and says nothing', async () => {
    const h = await autoTenerife();
    fix(h, TENERIFE);
    fix(h, [28.1, -16.7]);
    await expectTenerifeKept(h);
    expect(banner(h).hidden).toBe(true);
    expect(h.map.focus.mock.calls).toEqual([[latLon(TENERIFE), 13]]);
  });

  it('uses up the check: a later fix elsewhere changes nothing', async () => {
    const h = await autoTenerife();
    fix(h, TENERIFE);
    fix(h, MADRID);
    await expectTenerifeKept(h);
    expect(h.map.focus).toHaveBeenCalledTimes(1);
  });
});

describe('near a border and outside Spain', () => {
  it('a position at most 5 km closer to the neighbour keeps the current area and centres the map', async () => {
    const h = await started('19', 'auto');
    fix(h, AZUQUECA); // Madrid is nearer (2.8 km) than Guadalajara (7.5 km), but not by 5 km
    await flush();
    expect(state(h).area).toBe('19');
    expect(requestedAreas(h)).toEqual(['19']);
    expect(h.map.focus.mock.calls).toEqual([[latLon(AZUQUECA), 13]]);
    expect(banner(h).hidden).toBe(true);
  });

  it('in Madrid, Azuqueca keeps Madrid and centres the map', async () => {
    const h = await started('28', 'auto');
    fix(h, AZUQUECA);
    await flush();
    expect(state(h).area).toBe('28');
    expect(requestedAreas(h)).toEqual(['28']);
    expect(h.map.focus.mock.calls).toEqual([[latLon(AZUQUECA), 13]]);
  });

  it('in Madrid, Seseña switches to Toledo', async () => {
    const h = await started('28', 'auto');
    fix(h, SESENA);
    await flush();
    expect(state(h)).toMatchObject({ area: '45', areaMode: 'auto' });
    expect(requestedAreas(h)).toEqual(['28', '45']);
    expect(h.map.focus.mock.calls).toEqual([[latLon(SESENA), 13]]);
    expect(banner(h).textContent).toBe(switchedTo('Toledo'));
  });

  it.each<[string, Pos]>([['Paris', PARIS], ['Faro', FARO]])(
    '%s is outside: nothing changes and nothing is shown',
    async (_name, pos) => {
      const h = await autoTenerife();
      fix(h, pos);
      await expectTenerifeKept(h);
      expect(h.map.focus).not.toHaveBeenCalled();
      expect(banner(h).hidden).toBe(true);
      expect(isAreaDialogOpen(h)).toBe(false);
      expect(storedPrefs(h)).toMatchObject({ area: 'tenerife', areaMode: 'auto' });
    },
  );

  it('outside uses up the check, and returning to the app checks again', async () => {
    const h = await autoTenerife();
    fix(h, PARIS);
    fix(h, MADRID);
    await expectTenerifeKept(h);
    returnToApp(h);
    await expectSwitchedToMadrid(h);
  });

  it.each<[string, Pos, AreaId]>([
    ['Elvas', ELVAS, '06'],
    ['Andorra la Vella', [42.51, 1.52], '25'],
    ['Bayonne', [43.49, -1.47], '31'],
  ])('%s, just across the border, switches to the nearest Spanish area', async (_name, pos, area) => {
    const h = await autoTenerife();
    fix(h, pos);
    await flush();
    expect(state(h)).toMatchObject({ area, areaMode: 'auto' });
    expect(requestedAreas(h)).toEqual(['tenerife', area]);
    expect(h.map.focus.mock.calls).toEqual([[latLon(pos), 13]]);
    expect(banner(h).textContent).toBe(switchedTo(areaById(area).name));
  });
});

describe('a fixed area never changes by itself', () => {
  const events: [string, (h: Harness) => void][] = [
    ['a first fix in another area', (h) => fix(h, MADRID)],
    ['returning to the app', (h) => {
      fix(h, MADRID);
      returnToApp(h);
      fix(h, MADRID);
    }],
    ['"Mi ubicación"', (h) => {
      fix(h, MADRID);
      locate(h);
    }],
    ['reconnecting', (h) => {
      goOffline(h);
      fix(h, MADRID);
      goOnline(h);
    }],
    ['closing the list without choosing', (h) => {
      openList(h);
      fix(h, MADRID);
      closeList(h);
    }],
  ];
  it.each(events)('%s', async (_name, act) => {
    const h = await fixedTenerife();
    act(h);
    await expectTenerifeKept(h);
    expect(storedPrefs(h)).toEqual({ area: 'tenerife', areaMode: 'fixed' });
  });

  it.each(events)('saved without a mode: %s', async (_name, act) => {
    const h = setup({ fetch: byArea, prepare: seedPrefs({ area: 'tenerife' }) });
    await flush();
    act(h);
    await expectTenerifeKept(h);
    expect(state(h).areaMode).toBe('fixed');
  });

  it('"Mi ubicación" in another area only centres the map on the user', async () => {
    const h = await fixedTenerife();
    fix(h, MADRID);
    locate(h);
    expect(h.map.focus.mock.calls).toEqual([[latLon(MADRID), 15]]);
    await expectTenerifeKept(h);
  });

  it('picking an area by hand after an automatic switch stops later switches', async () => {
    const h = await autoTenerife();
    fix(h, MADRID);
    await expectSwitchedToMadrid(h);
    chooseArea(h, 'Sevilla');
    expect(storedPrefs(h)).toMatchObject({ area: '41', areaMode: 'fixed' });
    returnToApp(h); // the last known position is still Madrid
    fix(h, TENERIFE);
    locate(h);
    goOnline(h);
    await flush();
    expect(state(h)).toMatchObject({ area: '41', areaMode: 'fixed' });
    expect(requestedAreas(h)).toEqual(['tenerife', '28', '41']);
  });
});

describe('the first centring', () => {
  it('a fix inside the bounds of the area, but in another area, does not centre the map', async () => {
    const h = await started('28', 'fixed');
    fix(h, SESENA); // Toledo
    expect(h.map.focus).not.toHaveBeenCalled();
    fix(h, MADRID);
    fix(h, AZUQUECA);
    expect(h.map.focus.mock.calls).toEqual([[latLon(MADRID), 13]]);
  });

  it("an 'unavailable' update does not centre the map on the old position it repeats", async () => {
    const h = await started('28', 'fixed');
    fix(h, TENERIFE);
    chooseArea(h, 'Tenerife');
    h.geo.error(UNAVAILABLE);
    expect(h.map.focus).not.toHaveBeenCalled();
    fix(h, TENERIFE);
    expect(h.map.focus.mock.calls).toEqual([[latLon(TENERIFE), 13]]);
  });

  it('in a fixed area an inaccurate fix does not centre the map, and the next good one does', async () => {
    const h = await fixedTenerife();
    fix(h, TENERIFE, 30_001);
    expect(h.map.focus).not.toHaveBeenCalled();
    fix(h, TENERIFE, 30_000);
    expect(h.map.focus.mock.calls).toEqual([[latLon(TENERIFE), 13]]);
  });
});

describe('location denied', () => {
  it.each(['auto', 'fixed'] as const)('with a saved area (%s): it stays and no list opens', async (mode) => {
    const h = await started('tenerife', mode);
    h.geo.error(DENIED);
    await expectTenerifeKept(h);
    expect(isAreaDialogOpen(h)).toBe(false);
    expect(banner(h).hidden).toBe(true);
    expect(storedPrefs(h)).toEqual({ area: 'tenerife', areaMode: mode });
  });
});

describe('inaccurate fixes', () => {
  it('30,001 m neither switches nor centres, and the next good fix does both', async () => {
    const h = await autoTenerife();
    fix(h, MADRID, 30_001);
    await expectTenerifeKept(h);
    expect(h.map.focus).not.toHaveBeenCalled();
    fix(h, MADRID, 20);
    await expectSwitchedToMadrid(h);
    expect(h.map.focus.mock.calls).toEqual([[latLon(MADRID), 13]]);
  });

  it('30,000 m counts', async () => {
    const h = await autoTenerife();
    fix(h, MADRID, 30_000);
    await expectSwitchedToMadrid(h);
    expect(h.map.focus.mock.calls).toEqual([[latLon(MADRID), 13]]);
  });

  it('an inaccurate last position is not used on returning to the app', async () => {
    const h = await autoTenerife();
    fix(h, MADRID, 50_000);
    returnToApp(h);
    await expectTenerifeKept(h);
  });
});

describe('without a connection', () => {
  it.each([
    ['at once', 0],
    ['10 minutes later', 10 * MINUTE],
  ])('no cache of the new area: Tenerife stays, and reconnecting %s switches once', async (_name, wait) => {
    const h = await autoTenerife();
    goOffline(h);
    fix(h, MADRID);
    fix(h, MADRID);
    await vi.advanceTimersByTimeAsync(wait);
    await expectTenerifeKept(h);
    expect(state(h).status).toBe('ready');
    expect(h.map.focus).not.toHaveBeenCalled();
    expect(storedPrefs(h)).toMatchObject({ area: 'tenerife', areaMode: 'auto' });

    goOnline(h);
    await expectSwitchedToMadrid(h);
    expect(requestedAreas(h)).toEqual(['tenerife', '28']);
    expect(h.map.focus.mock.calls).toEqual([[latLon(MADRID), 13]]);
    expect(banner(h).textContent).toBe(switchedTo('Madrid'));

    goOnline(h);
    await flush();
    expect(requestedAreas(h)).toEqual(['tenerife', '28']);
    expect(h.map.focus).toHaveBeenCalledTimes(1);
  });

  it('does not switch on reconnecting when the user moved back meanwhile', async () => {
    const h = await autoTenerife();
    goOffline(h);
    fix(h, MADRID);
    fix(h, TENERIFE);
    goOnline(h);
    await expectTenerifeKept(h);
    expect(h.map.focus.mock.calls).toEqual([[latLon(TENERIFE), 13]]);
  });

  it('reconnecting does not check a position when no check is pending', async () => {
    const h = await autoTenerife();
    fix(h, TENERIFE); // uses up the check
    fix(h, MADRID);
    goOffline(h);
    goOnline(h);
    await expectTenerifeKept(h);
  });

  it('with a cache of the new area: switches and shows it', async () => {
    const h = setup({
      fetch: () => Promise.reject(fetchError('offline')),
      online: false,
      prepare: (st) => {
        seedPrefs({ area: 'tenerife', areaMode: 'auto' })(st);
        seedCache(st, [stM, stN], '28');
      },
    });
    await flush();
    expect(state(h).area).toBe('tenerife');
    fix(h, MADRID);
    await flush();
    expect(state(h)).toMatchObject({ area: '28', areaMode: 'auto', status: 'ready', dataSource: 'cache' });
    expect(ids(h)).toEqual(['M', 'N']);
    expect(h.map.focus.mock.calls).toEqual([[latLon(MADRID), 13]]);
    expect(h.map.fitArea).not.toHaveBeenCalled();
  });
});

describe('returning to the app', () => {
  /** Automatic Tenerife whose start-up check is used up. */
  async function settled(): Promise<Harness> {
    const h = await autoTenerife();
    fix(h, TENERIFE);
    return h;
  }

  it('a fix 30 seconds after returning switches', async () => {
    const h = await settled();
    returnToApp(h);
    await vi.advanceTimersByTimeAsync(30_000);
    fix(h, MADRID);
    await expectSwitchedToMadrid(h);
    expect(h.map.focus).toHaveBeenLastCalledWith(latLon(MADRID), 13);
  });

  it('a fix 31 seconds after returning does not', async () => {
    const h = await settled();
    returnToApp(h);
    await vi.advanceTimersByTimeAsync(31_000);
    fix(h, MADRID);
    await expectTenerifeKept(h);
  });

  it('a position that moved while the app was open is checked at once', async () => {
    const h = await settled();
    fix(h, MADRID);
    await expectTenerifeKept(h);
    returnToApp(h);
    await expectSwitchedToMadrid(h);
    expect(h.map.focus.mock.calls).toEqual([[latLon(TENERIFE), 13], [latLon(MADRID), 13]]);
  });

  it('after more than 30 minutes away, the new area is requested once', async () => {
    const h = await settled();
    fix(h, MADRID);
    setVisible(h, false);
    await vi.advanceTimersByTimeAsync(31 * MINUTE);
    setVisible(h, true);
    await expectSwitchedToMadrid(h);
  });

  it('becoming hidden does nothing', async () => {
    const h = await settled();
    fix(h, MADRID);
    setVisible(h, false);
    fix(h, MADRID);
    await expectTenerifeKept(h);
  });

  it('does not shorten a check that has no time limit', async () => {
    const h = await autoTenerife(); // no fix yet
    returnToApp(h);
    await vi.advanceTimersByTimeAsync(10 * MINUTE);
    fix(h, MADRID);
    await expectSwitchedToMadrid(h);
  });

  it("an 'unavailable' update does not use up the check", async () => {
    const h = await settled();
    returnToApp(h);
    h.geo.error(UNAVAILABLE); // repeats the old position in Tenerife
    fix(h, MADRID);
    await expectSwitchedToMadrid(h);
  });

  it("an 'unavailable' update with an old position in another area does not switch", async () => {
    const h = await autoTenerife();
    fix(h, TENERIFE);
    returnToApp(h);
    await vi.advanceTimersByTimeAsync(31_000);
    fix(h, MADRID); // too late
    setVisible(h, false);
    h.geo.error(UNAVAILABLE);
    await expectTenerifeKept(h);
  });
});

describe('"Automática" in the area list', () => {
  it.each([['auto', 'true'], ['fixed', 'false']] as const)(
    'is the first choice, and in %s mode its pressed state is %s',
    async (mode, pressed) => {
      const h = await started('tenerife', mode);
      openList(h);
      const buttons = Array.from(areaDialog(h)!.querySelectorAll('.area-auto, .area-option'));
      expect(buttons.length).toBeGreaterThan(60);
      expect(buttons[0]).toBe(autoButton(h));
      expect(autoButton(h)!.textContent).toContain('Automática');
      expect(autoButton(h)!.getAttribute('aria-pressed')).toBe(pressed);
    },
  );

  it('from a fixed area with a known position elsewhere: switches at once', async () => {
    const h = await fixedTenerife();
    fix(h, MADRID);
    chooseAuto(h);
    expect(isAreaDialogOpen(h)).toBe(false);
    await expectSwitchedToMadrid(h);
    expect(h.map.focus.mock.calls).toEqual([[latLon(MADRID), 13]]);
    expect(banner(h).textContent).toBe(switchedTo('Madrid'));
  });

  it('from a fixed area without a position: the next fix switches, however late', async () => {
    const h = await fixedTenerife();
    chooseAuto(h);
    expect(isAreaDialogOpen(h)).toBe(false);
    expect(storedPrefs(h)).toMatchObject({ area: 'tenerife', areaMode: 'auto' });
    expect(banner(h).hidden).toBe(true);
    await expectTenerifeKept(h);
    await vi.advanceTimersByTimeAsync(10 * MINUTE);
    fix(h, MADRID);
    await expectSwitchedToMadrid(h);
  });

  it('chosen again after the check was used up and the position was lost: the next fix switches', async () => {
    const h = await autoTenerife();
    fix(h, TENERIFE);
    h.geo.error(DENIED);
    chooseAuto(h);
    await vi.advanceTimersByTimeAsync(MINUTE);
    fix(h, MADRID);
    await expectSwitchedToMadrid(h);
  });

  it('inside the current area: only the mode changes', async () => {
    const h = await fixedTenerife();
    fix(h, TENERIFE);
    chooseAuto(h);
    await expectTenerifeKept(h);
    expect(storedPrefs(h)).toMatchObject({ area: 'tenerife', areaMode: 'auto' });
    expect(banner(h).hidden).toBe(true);
    openList(h);
    expect(autoButton(h)!.getAttribute('aria-pressed')).toBe('true');
  });

  it.each<[string, SetupOptions, (h: Harness) => void]>([
    ['denied', {}, (h) => h.geo.error(DENIED)],
    ['unsupported', { geolocation: false }, () => {}],
  ])('with the location %s: says what it needs, saves the mode and can be reopened', async (_name, opts, act) => {
    const h = await fixedTenerife(opts);
    act(h);
    chooseAuto(h);
    expect(isAreaDialogOpen(h)).toBe(false);
    expect(banner(h).textContent).toBe(S.autoNeedsLocation);
    expect(storedPrefs(h)).toMatchObject({ area: 'tenerife', areaMode: 'auto' });
    await expectTenerifeKept(h);
    openList(h);
  });

  it('for a new user without permission: closes the list, saves the mode and no area', async () => {
    const h = newUser();
    h.geo.error(DENIED);
    expect(isAreaDialogOpen(h)).toBe(true);
    chooseAuto(h);
    await flush();
    expect(isAreaDialogOpen(h)).toBe(false);
    expect(banner(h).textContent).toBe(S.autoNeedsLocation);
    expect(storedPrefs(h)).toMatchObject({ areaMode: 'auto' });
    expect(storedPrefs(h)).not.toHaveProperty('area');
    expect(h.fetchStations).not.toHaveBeenCalled();
  });
});

describe('"Mi ubicación" in automatic mode', () => {
  it('with the area list open: centres the map at zoom 15 and keeps the area', async () => {
    const h = await autoTenerife();
    fix(h, TENERIFE);
    fix(h, MADRID);
    openList(h);
    h.map.focus.mockClear();
    locate(h);
    expect(h.map.focus.mock.calls).toEqual([[latLon(MADRID), 15]]);
    expect(state(h).area).toBe('tenerife');
    expect(requestedAreas(h)).toEqual(['tenerife']);
  });

  it('offline, in another area without a cache: centres the map at zoom 15 and keeps the area', async () => {
    const h = await autoTenerife();
    goOffline(h);
    fix(h, MADRID);
    h.map.focus.mockClear();
    locate(h);
    expect(h.map.focus.mock.calls).toEqual([[latLon(MADRID), 15]]);
    await expectTenerifeKept(h);
  });

  it('in another area: switches with a single map move, at zoom 15', async () => {
    const h = await autoTenerife();
    fix(h, TENERIFE);
    fix(h, MADRID);
    h.map.focus.mockClear();
    locate(h);
    expect(h.map.focus.mock.calls).toEqual([[latLon(MADRID), 15]]);
    await expectSwitchedToMadrid(h);
    expect(banner(h).textContent).toBe(switchedTo('Madrid'));
    fix(h, MADRID);
    expect(h.map.focus).toHaveBeenCalledTimes(1);
  });

  it('in the same area: only centres the map', async () => {
    const h = await autoTenerife();
    fix(h, TENERIFE);
    h.map.focus.mockClear();
    locate(h);
    expect(h.map.focus.mock.calls).toEqual([[latLon(TENERIFE), 15]]);
    await expectTenerifeKept(h);
  });

  it('in another area without a connection: centres the map, and switches on reconnecting', async () => {
    const h = await autoTenerife();
    fix(h, TENERIFE);
    fix(h, MADRID);
    goOffline(h);
    h.map.focus.mockClear();
    locate(h);
    expect(h.map.focus.mock.calls).toEqual([[latLon(MADRID), 15]]);
    await expectTenerifeKept(h);
    goOnline(h);
    await expectSwitchedToMadrid(h);
  });
});

describe('while the area list is open', () => {
  it.each([['the close button', closeList], ['Escape', closeListWithEscape]])(
    'a fix in another area waits until the list is closed with %s',
    async (_name, close) => {
      const h = await autoTenerife();
      openList(h);
      fix(h, MADRID);
      await vi.advanceTimersByTimeAsync(5 * MINUTE);
      await expectTenerifeKept(h);
      expect(h.map.focus).not.toHaveBeenCalled();
      expect(isAreaDialogOpen(h)).toBe(true);
      close(h);
      await expectSwitchedToMadrid(h);
      expect(h.map.focus.mock.calls).toEqual([[latLon(MADRID), 13]]);
      expect(isAreaDialogOpen(h)).toBe(false);
    },
  );

  it('reconnecting and returning to the app wait too', async () => {
    const h = await autoTenerife();
    goOffline(h);
    fix(h, MADRID);
    openList(h);
    goOnline(h);
    returnToApp(h);
    await expectTenerifeKept(h);
    closeList(h);
    await expectSwitchedToMadrid(h);
  });

  it('a position that waits for the list has no time limit', async () => {
    const h = await autoTenerife();
    fix(h, TENERIFE); // uses up the first check
    fix(h, MADRID);
    openList(h);
    returnToApp(h);
    await vi.advanceTimersByTimeAsync(5 * MINUTE);
    await expectTenerifeKept(h);
    closeList(h);
    await expectSwitchedToMadrid(h);
  });

  it('closing it when no check is pending changes nothing', async () => {
    const h = await autoTenerife();
    fix(h, TENERIFE);
    fix(h, MADRID);
    openList(h);
    closeList(h);
    await expectTenerifeKept(h);
  });

  it('choosing an area instead saves it as fixed, and no switch follows', async () => {
    const h = await autoTenerife();
    openList(h);
    fix(h, MADRID);
    chooseArea(h, 'Sevilla');
    await flush();
    fix(h, MADRID);
    returnToApp(h);
    openList(h);
    closeList(h);
    await flush();
    expect(state(h).area).toBe('41');
    expect(storedPrefs(h)).toMatchObject({ area: '41', areaMode: 'fixed' });
    expect(requestedAreas(h)).toEqual(['tenerife', '41']);
    expect(h.map.fitArea.mock.calls).toEqual([[areaById('41').bounds]]);
  });
});

describe('new user', () => {
  it('starts on a map of Spain with the searching text and a button, and no list', async () => {
    const h = newUser();
    await flush();
    expect(isAreaDialogOpen(h)).toBe(false);
    expect(listText(h)).toContain('Buscando tu ubicación…');
    expect(h.root.querySelector('.choose-area-btn')!.textContent).toBe('Elegir zona');
    expect(areaLabel(h)).toBe(S.chooseArea);
    expect(h.createMapView.mock.calls[0]![1]!.bounds).toEqual(SPAIN_BOUNDS);
    expect(h.fetchStations).not.toHaveBeenCalled();
  });

  it('a fix in Madrid loads it, without opening the list', async () => {
    const h = newUser();
    fix(h, MADRID);
    expect(isAreaDialogOpen(h)).toBe(false);
    await expectSwitchedToMadrid(h);
    expect(requestedAreas(h)).toEqual(['28']);
    expect(h.map.focus.mock.calls).toEqual([[latLon(MADRID), 13]]);
    expect(banner(h).textContent).toBe(switchedTo('Madrid'));
    expect(isAreaDialogOpen(h)).toBe(false);
  });

  const failures: [string, (h: Harness) => void][] = [
    ['denied', (h) => h.geo.error(DENIED)],
    ['unavailable', (h) => h.geo.error(UNAVAILABLE)],
    ['inaccurate', (h) => fix(h, MADRID, 30_001)],
    ['outside', (h) => fix(h, PARIS)],
  ];

  it.each(failures)('location %s: opens the list once, and not again after closing it', async (_name, fail) => {
    const h = newUser();
    expect(isAreaDialogOpen(h)).toBe(false);
    fail(h);
    expect(isAreaDialogOpen(h)).toBe(true);
    expect(listText(h)).not.toContain(S.locationPending);
    closeList(h);
    expect(listText(h)).toContain(S.chooseAreaHelp);
    expect(h.root.querySelector('.choose-area-btn')).not.toBeNull();
    fail(h);
    returnToApp(h);
    fail(h);
    await flush();
    expect(isAreaDialogOpen(h)).toBe(false);
    expect(h.fetchStations).not.toHaveBeenCalled();
  });

  it('location unsupported: opens the list once, and not again after closing it', async () => {
    const h = newUser({ geolocation: false });
    expect(isAreaDialogOpen(h)).toBe(true);
    expect(listText(h)).not.toContain(S.locationPending);
    closeList(h);
    returnToApp(h);
    goOnline(h);
    await vi.advanceTimersByTimeAsync(MINUTE);
    expect(isAreaDialogOpen(h)).toBe(false);
    expect(h.fetchStations).not.toHaveBeenCalled();
  });

  it.each(failures)('opening and closing the list by hand first prevents it: %s', (_name, fail) => {
    const h = newUser();
    expect(isAreaDialogOpen(h)).toBe(false);
    openList(h);
    closeList(h);
    fail(h);
    expect(isAreaDialogOpen(h)).toBe(false);
  });

  it.each(failures.slice(0, 3))('after %s and closing the list, a later good fix finds the area', async (_name, fail) => {
    const h = newUser();
    fail(h);
    closeList(h);
    fix(h, MADRID);
    await expectSwitchedToMadrid(h);
    expect(isAreaDialogOpen(h)).toBe(false);
  });

  it('offline: no list opens, and Madrid is found on reconnecting', async () => {
    const h = newUser({ online: false });
    fix(h, MADRID);
    await flush();
    expect(isAreaDialogOpen(h)).toBe(false);
    expect(state(h).area).toBeNull();
    expect(h.fetchStations).not.toHaveBeenCalled();
    goOnline(h);
    await expectSwitchedToMadrid(h);
    expect(requestedAreas(h)).toEqual(['28']);
    expect(isAreaDialogOpen(h)).toBe(false);
  });

  it('offline with the location still pending: going online does not open the list', async () => {
    const h = newUser({ online: false });
    await flush();
    goOnline(h);
    await flush();
    expect(isAreaDialogOpen(h)).toBe(false);
    expect(listText(h)).toContain(S.locationPending);
    expect(h.fetchStations).not.toHaveBeenCalled();
  });

  it('offline with the location denied: no list, and going online opens it once', async () => {
    const h = newUser({ online: false });
    h.geo.error(DENIED);
    await flush();
    expect(isAreaDialogOpen(h)).toBe(false);
    goOnline(h);
    expect(isAreaDialogOpen(h)).toBe(true);
    closeList(h);
    goOnline(h);
    await flush();
    expect(isAreaDialogOpen(h)).toBe(false);
    expect(h.fetchStations).not.toHaveBeenCalled();
  });

  it('a first fix outside Spain gives no area and no centring, and a later one in Madrid finds it', async () => {
    const LISBON: Pos = [38.72, -9.14];
    const h = newUser();
    fix(h, LISBON);
    await flush();
    expect(state(h).area).toBeNull();
    expect(h.map.focus).not.toHaveBeenCalled();
    expect(h.fetchStations).not.toHaveBeenCalled();
    closeList(h); // outside opened the list
    fix(h, MADRID);
    await expectSwitchedToMadrid(h);
    expect(h.map.focus.mock.calls).toEqual([[latLon(MADRID), 13]]);
  });
});

describe('what release 1 saved', () => {
  // The exact text that release 1 writes to the storage.
  it.each<[string, string | null, AreaId | null, 'auto' | 'fixed', AreaId]>([
    [
      'used the app before areas existed', '{"fuel":"g95","sortBy":"distance","scope":"all","area":"tenerife","areaMode":"auto"}',
      'tenerife', 'auto', '28',
    ],
    [
      'picked Tenerife', '{"fuel":"g95","sortBy":"distance","scope":"all","area":"tenerife","areaMode":"fixed"}',
      'tenerife', 'fixed', 'tenerife',
    ],
    [
      'picked Sevilla', '{"fuel":"diesel","sortBy":"price","scope":"all","area":"41","areaMode":"fixed"}',
      '41', 'fixed', '41',
    ],
    [
      'changed a setting but picked no area', '{"fuel":"diesel","sortBy":"distance","scope":"all","areaMode":"auto"}',
      null, 'auto', '28',
    ],
    ['did nothing', null, null, 'auto', '28'],
    [
      'an area without a mode', '{"fuel":"g95","sortBy":"distance","scope":"all","area":"tenerife"}',
      'tenerife', 'fixed', 'tenerife',
    ],
    [
      'an area with an invalid mode', '{"fuel":"g95","sortBy":"distance","scope":"all","area":"tenerife","areaMode":"x"}',
      'tenerife', 'fixed', 'tenerife',
    ],
    [
      'comes straight from the version without areas', '{"fuel":"g95","sortBy":"distance","scope":"all"}',
      'tenerife', 'auto', '28',
    ],
  ])('%s', async (_name, stored, area, areaMode, afterMadridFix) => {
    const h = newUser({
      prepare: (st) => {
        if (stored !== null) st.map.set(PREFS_KEY, stored);
      },
    });
    expect(state(h)).toMatchObject({ area, areaMode });
    expect(isAreaDialogOpen(h)).toBe(false);
    await flush();
    fix(h, MADRID);
    await flush();
    expect(state(h)).toMatchObject({ area: afterMadridFix, areaMode });
    expect(requestedAreas(h)).toEqual([...new Set([area, afterMadridFix])].filter((a) => a !== null));
    expect(h.map.fitArea).not.toHaveBeenCalled();
  });
});

describe('late results', () => {
  it.each([
    ['Tenerife first', [0, 1]],
    ['Madrid first', [1, 0]],
  ])('a switch while Tenerife is loading shows and caches only Madrid: %s', async (_name, order) => {
    const p = pendingFetch();
    const h = setup({ fetch: p.fetch, prepare: seedPrefs({ area: 'tenerife', areaMode: 'auto' }) });
    fix(h, MADRID);
    expect(p.requests.map((r) => r.area)).toEqual(['tenerife', '28']);
    expect(p.requests.map((r) => r.signal.aborted)).toEqual([true, false]);
    const answers = [[stA, stB, stC], [stM, stN]];
    for (const i of order) {
      p.requests[i]!.resolve(result(answers[i]!));
      await flush();
      expect(ids(h)).not.toContain('A');
    }
    expect(ids(h)).toEqual(['M', 'N']);
    expect(state(h)).toMatchObject({ area: '28', status: 'ready', dataSource: 'live' });
    expect(h.storage.setItem.mock.calls.filter((c) => c[0] === CACHE_KEY)).toHaveLength(1);
    expect(loadCachedStations(h.storage)!.area).toBe('28');
    expect(loadCachedStations(h.storage)!.stations.map((s) => s.id)).toEqual(['M', 'N']);
  });
});

describe('notices', () => {
  it('a second switch gets its full 6 seconds', async () => {
    const h = await autoTenerife();
    fix(h, MADRID);
    await vi.advanceTimersByTimeAsync(4_000);
    fix(h, SEVILLA);
    returnToApp(h);
    expect(banner(h).textContent).toBe(switchedTo('Sevilla'));
    await vi.advanceTimersByTimeAsync(5_999);
    expect(banner(h).textContent).toBe(switchedTo('Sevilla'));
    await vi.advanceTimersByTimeAsync(1);
    expect(banner(h).hidden).toBe(true);
  });

  it('different notices share the same timer', async () => {
    const h = await fixedTenerife();
    h.geo.error(DENIED);
    locate(h);
    expect(banner(h).textContent).toBe(S.locationDeniedHelp);
    await vi.advanceTimersByTimeAsync(4_000);
    chooseAuto(h);
    expect(banner(h).textContent).toBe(S.autoNeedsLocation);
    await vi.advanceTimersByTimeAsync(5_999);
    expect(banner(h).textContent).toBe(S.autoNeedsLocation);
    await vi.advanceTimersByTimeAsync(1);
    expect(banner(h).hidden).toBe(true);
  });

  it('leaves no timer behind once a notice has expired', async () => {
    const h = await autoTenerife();
    fix(h, MADRID);
    await vi.advanceTimersByTimeAsync(6_000);
    expect(banner(h).hidden).toBe(true);
    await flush();
    h.app.destroy();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('picking another area removes the notice', async () => {
    const h = await autoTenerife();
    fix(h, MADRID);
    expect(banner(h).textContent).toBe(switchedTo('Madrid'));
    chooseArea(h, 'Sevilla');
    expect(banner(h).hidden).toBe(true);
    expect(banner(h).textContent).toBe('');
  });
});

describe('privacy', () => {
  it('the position is in no request and is never stored', async () => {
    const request = vi.fn((..._args: Parameters<typeof fetch>) =>
      Promise.resolve({ ok: false, status: 503 } as Response),
    );
    const otherChannel = vi.fn();
    vi.stubGlobal('fetch', request);
    vi.stubGlobal('XMLHttpRequest', otherChannel);
    vi.stubGlobal('WebSocket', otherChannel);
    vi.stubGlobal('EventSource', otherChannel);
    const h = await autoTenerife({ fetch: (area, signal) => fetchFromApi(area, { signal }) });
    fix(h, [40.41687, -3.70379], 17);
    await flush();
    locate(h);
    returnToApp(h);
    await flush();

    expect(state(h).area).toBe('28');
    // The province is the only thing a request says.
    const urls = request.mock.calls.map(([url]) => String(url));
    expect([...new Set(urls)]).toEqual([stationsUrl('tenerife'), stationsUrl('28')]);
    for (const [, init] of request.mock.calls) {
      expect(Object.keys(init!).sort()).toEqual(['cache', 'headers', 'signal']);
      expect(init!.headers).toEqual({ Accept: 'application/json' });
    }
    expect(otherChannel).not.toHaveBeenCalled();
    for (const call of h.fetchStations.mock.calls) {
      expect(call).toEqual([expect.stringMatching(/^(tenerife|28)$/), expect.any(AbortSignal)]);
    }
    const stored = h.storage.setItem.mock.calls.flat().join('\n');
    expect(stored).not.toMatch(/40\.41|3\.70/);
  });
});
