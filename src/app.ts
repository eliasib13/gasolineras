import type { AppState, LatLon, Station, StationsResult } from './types';
import type { MapView } from './map/mapView';
import type { StorageLike } from './state/preferences';
import type { Store } from './state/store';
import { FetchError } from './data/api';
import { areaById, groupsPins, SPAIN_BOUNDS, timeZoneOf, type AreaId, type AreaMode } from './data/areas';
import { haversineKm, type Bounds } from './domain/geo';
import { openStatus } from './domain/hours';
import { fuelById } from './fuels';
import { detectArea } from './geo/detectArea';
import { watchUserLocation } from './geo/location';
import { loadFavorites, saveFavorites, toggleFavorite } from './state/favorites';
import { initialArea } from './state/initialArea';
import { loadPrefs, savePrefs } from './state/preferences';
import { availableFuels, effectiveSort, listItems, markerModels, selectedStation } from './state/selectors';
import { loadCachedStations, saveCachedStations } from './state/stationCache';
import { createStore, initialState } from './state/store';
import { createAreaPicker } from './ui/areaPicker';
import { createBottomSheet } from './ui/bottomSheet';
import { createControls } from './ui/controls';
import { h } from './ui/dom';
import { createFuelFilter } from './ui/fuelFilter';
import { createStationDetail } from './ui/stationDetail';
import { createStationList } from './ui/stationList';
import { S } from './ui/strings';

export interface AppDeps {
  root: HTMLElement;
  fetchStations: (area: AreaId, signal: AbortSignal) => Promise<StationsResult>;
  geolocation: Geolocation | undefined;
  createMapView: (
    el: HTMLElement,
    opts?: { bottomInset?: () => number; storage?: StorageLike | null; bounds?: Bounds },
  ) => MapView;
  storage: StorageLike | null;
  now: () => Date;
  isOnline: () => boolean;
  win: Pick<Window, 'addEventListener' | 'removeEventListener'>;
  doc: Pick<Document, 'addEventListener' | 'removeEventListener'> & { visibilityState: string };
  platform: 'ios' | 'other';
}

export interface App {
  store: Store<AppState>;
  refresh(): Promise<void>;
  destroy(): void;
}

interface ActiveRequest {
  area: AreaId;
  controller: AbortController;
  promise: Promise<void>;
}

const TICK_MS = 30_000;
const NOTICE_MS = 6_000;
const STALE_MS = 30 * 60_000;
const RETURN_CHECK_MS = 30_000;
const MAX_ACCURACY_M = 30_000;
const USER_ZOOM = 13;
const LOCATE_ZOOM = 15;

export function createApp(deps: AppDeps): App {
  const { storage } = deps;
  const prefs = loadPrefs(storage);
  const start = initialArea(storage);
  const store = createStore<AppState>(
    initialState({ ...prefs, ...start }, deps.now(), deps.isOnline(), loadFavorites(storage)),
  );
  // An existing user without a saved area: keep the one just decided.
  if (start.area !== null && prefs.area === undefined) persistPrefs();

  if (start.area !== null) store.setState(cachedPatch(start.area) ?? {});

  let destroyed = false;
  let active: ActiveRequest | null = null;
  let notice: string | null = null;
  let noticeTimer: ReturnType<typeof setTimeout> | null = null;
  let focusedOnUser = false;
  let pickerOpen = false;
  // The list opens by itself at most once, and never after the user has opened it.
  let pickerOffered = false;
  // Until when the next usable fix is checked for a change of area. Infinity: no limit; null: not checked.
  let armedUntil: number | null = Infinity;

  // ---- DOM ----
  const mapEl = h('div', { class: 'map' });

  const fuelFilter = createFuelFilter({ onSelect: (fuel) => {
    store.setState({ fuel });
    persistPrefs();
  } });
  const topBar = h('div', { class: 'top-bar' }, fuelFilter.el);

  const controls = createControls({ onRefresh: () => void refresh(), onLocate: locate, onArea: openPicker });

  const sheet = createBottomSheet({ onSnapChange: (sheet) => store.setState({ sheet }) });

  const list = createStationList({
    onSelect: select,
    onSort: (sortBy) => {
      store.setState({ sortBy });
      persistPrefs();
    },
    onScope: (scope) => {
      store.setState({ scope });
      persistPrefs();
    },
    onToggleFavorite: toggleFav,
    onRetry: () => void refresh(),
    onChooseArea: openPicker,
    onSearch: (query) => store.setState({ query }),
    onSearchFocus: () => {
      if (store.getState().sheet === 'peek') store.setState({ sheet: 'half' });
    },
  });
  const detail = createStationDetail({
    onBack: () => store.setState({ selectedId: null }),
    onToggleFavorite: toggleFav,
  });
  let mounted: 'list' | 'detail' | null = null;

  const picker = createAreaPicker({
    onSelect: (id) => {
      pickerOpen = false;
      setArea(id as AreaId, 'fixed');
      renderPicker(store.getState());
    },
    onAuto: () => {
      pickerOpen = false;
      store.setState({ areaMode: 'auto' });
      persistPrefs();
      armedUntil = Infinity;
      checkArea(USER_ZOOM);
      const { status } = store.getState().geo;
      if (status === 'denied' || status === 'unsupported') showNotice(S.autoNeedsLocation);
    },
    onClose: () => {
      pickerOpen = false;
      renderPicker(store.getState());
      if (isArmed()) checkArea(USER_ZOOM);
    },
  });

  deps.root.append(mapEl, topBar, controls.el, sheet.el, picker.el);
  const map = deps.createMapView(mapEl, {
    bottomInset: () => sheet.coveredHeight(store.getState().sheet),
    storage,
    bounds: start.area === null ? SPAIN_BOUNDS : areaById(start.area).bounds,
  });

  function persistPrefs(): void {
    const s = store.getState();
    savePrefs(storage, { fuel: s.fuel, sortBy: s.sortBy, scope: s.scope, area: s.area, areaMode: s.areaMode });
  }

  function toggleFav(id: string): void {
    const favorites = toggleFavorite(store.getState().favorites, id);
    store.setState({ favorites });
    saveFavorites(storage, favorites);
  }

  // ---- actions ----
  function select(id: string): void {
    const s = store.getState();
    const station = s.stations.find((x) => x.id === id);
    if (!station) return;
    store.setState({ selectedId: id, sheet: s.sheet === 'peek' ? 'half' : s.sheet });
    map.focus({ lat: station.lat, lon: station.lon });
  }

  /** Replaces the notice and restarts its time. The caller renders. */
  function setNotice(text: string | null): void {
    if (noticeTimer !== null) clearTimeout(noticeTimer);
    noticeTimer = null;
    notice = text;
    if (text !== null) noticeTimer = setTimeout(() => showNotice(null), NOTICE_MS);
  }

  function showNotice(text: string | null): void {
    setNotice(text);
    render(store.getState());
  }

  function locate(): void {
    const { geo } = store.getState();
    if (geo.position) {
      if (!checkArea(LOCATE_ZOOM)) map.focus(geo.position, LOCATE_ZOOM);
    } else if (geo.status === 'denied') {
      showNotice(S.locationDeniedHelp);
    }
  }

  function openPicker(): void {
    pickerOpen = true;
    pickerOffered = true;
    renderPicker(store.getState());
  }

  /** Without an area, and with no way to find it now, the user has to choose one. Call it after checking the area. */
  function offerPicker(): void {
    const { area, geo, online } = store.getState();
    // Offline there is nothing to show for any area.
    if (area !== null || pickerOffered || !online || geo.status === 'pending') return;
    openPicker();
  }

  function usablePosition(): LatLon | null {
    const { position, accuracyM } = store.getState().geo;
    return accuracyM !== null && accuracyM > MAX_ACCURACY_M ? null : position;
  }

  function isArmed(): boolean {
    return armedUntil !== null && deps.now().getTime() <= armedUntil;
  }

  /**
   * The only place where the area changes by itself: checks the last known position and switches when
   * it is in another area. Does nothing unless the mode is automatic. Returns whether it switched.
   */
  function checkArea(zoom: number): boolean {
    const { area, areaMode, online } = store.getState();
    const position = usablePosition();
    if (areaMode !== 'auto' || position === null) return false;
    if (pickerOpen) {
      armedUntil = Infinity; // never change under someone who is choosing
      return false;
    }
    const found = detectArea(position, area);
    if (found === null || found === area) {
      // Without an area there is nothing to protect from a change, so keep looking.
      armedUntil = area === null ? Infinity : null;
      return false;
    }
    if (!online && cachedPatch(found) === null) {
      armedUntil = Infinity;
      return false;
    }
    armedUntil = null;
    focusedOnUser = true;
    setArea(found, 'auto', { position, zoom });
    return true;
  }

  function cachedPatch(area: AreaId): Partial<AppState> | null {
    const cached = loadCachedStations(storage);
    if (cached?.area !== area) return null;
    return {
      stations: cached.stations,
      sourceDate: cached.sourceDate,
      fetchedAt: cached.fetchedAt,
      status: 'ready',
      dataSource: 'cache',
    };
  }

  /** `user` is given when the area follows the location: the map goes to the user instead of the whole area. */
  function setArea(area: AreaId, areaMode: AreaMode, user?: { position: LatLon; zoom: number }): void {
    if (area === store.getState().area) {
      store.setState({ areaMode });
      persistPrefs();
      return;
    }
    abortActive();
    setNotice(user ? S.areaSwitched(areaById(area).name) : null);
    store.setState({
      area,
      areaMode,
      stations: [],
      sourceDate: null,
      fetchedAt: null,
      dataSource: null,
      lastError: null,
      refreshing: false,
      status: 'loading',
      selectedId: null,
      query: '',
      ...cachedPatch(area),
    });
    persistPrefs();
    // One move only: Leaflet can ignore a second one while the first is animating.
    if (user) map.focus(user.position, user.zoom);
    else map.fitArea(areaById(area).bounds);
    void refresh();
  }

  function abortActive(): void {
    const old = active;
    active = null;
    old?.controller.abort();
  }

  function refresh(): Promise<void> {
    const { area } = store.getState();
    if (area === null) return Promise.resolve();
    if (active?.area === area) return active.promise;
    abortActive();
    store.setState({ refreshing: true });
    const controller = new AbortController();
    let p: Promise<StationsResult>;
    try {
      p = deps.fetchStations(area, controller.signal);
    } catch (e) {
      p = Promise.reject(e);
    }
    // Aborting only saves data: the `active !== mine` checks are what keeps a late answer out.
    const promise = p
      .then(
        (result) => {
          if (destroyed || active !== mine) return;
          const selectedId = store.getState().selectedId;
          store.setState({
            stations: result.stations,
            sourceDate: result.sourceDate,
            fetchedAt: result.fetchedAt,
            status: 'ready',
            dataSource: 'live',
            lastError: null,
            refreshing: false,
            selectedId: selectedId !== null && result.stations.some((x) => x.id === selectedId) ? selectedId : null,
          });
          saveCachedStations(storage, area, result);
        },
        (err: unknown) => {
          if (destroyed || active !== mine) return;
          store.setState({ lastError: err instanceof FetchError ? err.kind : 'network', refreshing: false });
          if (store.getState().stations.length === 0) {
            store.setState(cachedPatch(area) ?? { status: 'error' });
          }
        },
      )
      .then(() => {
        if (active === mine) active = null;
      });
    const mine: ActiveRequest = { area, controller, promise };
    active = mine;
    return promise;
  }

  // ---- rendering ----
  let prevStations: Station[] | null = null;
  let prevFuel: AppState['fuel'] | null = null;
  let prevQuery: string | null = null;
  let prevScope: AppState['scope'] | null = null;
  let prevFavorites: string[] | null = null;
  let prevSelected: string | null | undefined = undefined;
  let prevPos: LatLon | null | undefined = undefined;
  let prevAcc: number | null | undefined = undefined;

  let prevPicker: { open: boolean; current: AreaId | null; mode: AreaMode } | null = null;

  // The picker rebuilds its options on update, which would drop keyboard focus on every tick.
  function renderPicker(s: AppState): void {
    const next = { open: pickerOpen, current: s.area, mode: s.areaMode };
    if (prevPicker && prevPicker.open === next.open && prevPicker.current === next.current && prevPicker.mode === next.mode) return;
    prevPicker = next;
    picker.update({ ...next, showAuto: true });
  }

  function render(s: AppState): void {
    if (destroyed) return;
    const items = listItems(s);
    const areaName = s.area === null ? null : areaById(s.area).name;
    const timeZone = timeZoneOf(s.area);

    if (s.stations !== prevStations || s.fuel !== prevFuel || s.query !== prevQuery || s.scope !== prevScope || s.favorites !== prevFavorites || s.selectedId !== prevSelected) {
      prevStations = s.stations;
      prevFuel = s.fuel;
      prevQuery = s.query;
      prevScope = s.scope;
      prevFavorites = s.favorites;
      prevSelected = s.selectedId;
      map.setStations(markerModels(items, s.selectedId), groupsPins(s.area));
    }
    const pos = s.geo.position;
    if (prevPos === undefined || prevAcc === undefined || !samePos(pos, prevPos) || s.geo.accuracyM !== prevAcc) {
      if (prevPos !== undefined || pos !== null) map.setUserPosition(pos, s.geo.accuracyM);
      prevPos = pos;
      prevAcc = s.geo.accuracyM;
    }

    fuelFilter.update({ fuels: availableFuels(s.stations, s.fuel), selected: s.fuel });
    controls.update({
      status: s.status,
      refreshing: s.refreshing,
      lastError: s.lastError,
      online: s.online,
      sourceDate: s.sourceDate,
      fetchedAt: s.fetchedAt,
      now: s.now,
      geoStatus: s.geo.status,
      hasStations: s.stations.length > 0,
      dataSource: s.dataSource,
      notice,
      areaName,
      timeZone,
    });
    renderPicker(s);
    sheet.update({ snap: s.sheet });

    const selected = selectedStation(s);
    if (selected) {
      const item = items.find((i) => i.station.id === selected.id);
      detail.update({
        station: selected,
        selectedFuel: s.fuel,
        distanceKm: item
          ? item.distanceKm
          : s.geo.position
            ? haversineKm(s.geo.position, { lat: selected.lat, lon: selected.lon })
            : null,
        openState: item ? item.openState : openStatus(selected.hours, s.now, timeZone),
        platform: deps.platform,
        isFavorite: s.favorites.includes(selected.id),
      });
      if (mounted !== 'detail') {
        sheet.body.replaceChildren(detail.el);
        mounted = 'detail';
      }
    } else {
      list.update({
        status: s.status,
        lastError: s.lastError,
        items,
        query: s.query,
        scope: s.scope,
        favoriteTotal: s.favorites.length,
        favoriteInArea: s.stations.filter((x) => s.favorites.includes(x.id)).length,
        areaName,
        locating: s.area === null && s.geo.status === 'pending',
        fuel: fuelById(s.fuel),
        sortBy: effectiveSort(s),
        canSortByDistance: s.geo.position !== null,
        geoStatus: s.geo.status,
      });
      if (mounted !== 'list') {
        sheet.body.replaceChildren(list.el);
        mounted = 'list';
      }
    }
  }

  const unsubscribe = store.subscribe((s, prev) => {
    render(s);
    if (s.sheet !== prev.sheet) {
      requestAnimationFrame(() => {
        if (!destroyed) map.invalidateSize();
      });
    }
  });

  map.onMarkerClick(select);
  render(store.getState());

  // ---- events ----
  const tick = setInterval(() => store.setState({ now: deps.now() }), TICK_MS);

  const onOnline = (): void => {
    store.setState({ online: true });
    if (isArmed()) checkArea(USER_ZOOM);
    offerPicker();
    const s = store.getState();
    if (s.lastError !== null || s.status === 'error' || s.dataSource === 'cache') void refresh();
  };
  const onOffline = (): void => store.setState({ online: false });
  const onVisibility = (): void => {
    if (deps.doc.visibilityState !== 'visible') return;
    checkArea(USER_ZOOM);
    armedUntil = Math.max(armedUntil ?? 0, deps.now().getTime() + RETURN_CHECK_MS);
    const s = store.getState();
    const stale = s.fetchedAt === null ? !s.refreshing : deps.now().getTime() - s.fetchedAt.getTime() > STALE_MS;
    if (stale) void refresh();
  };
  deps.win.addEventListener('online', onOnline);
  deps.win.addEventListener('offline', onOffline);
  deps.doc.addEventListener('visibilitychange', onVisibility);

  void refresh();

  const stopGeo = watchUserLocation(deps.geolocation, (u) => {
    if (destroyed) return;
    store.setState({ geo: { status: u.status, position: u.position, accuracyM: u.accuracyM } });
    // Any other status may repeat an old position, which is not a fix.
    if (u.status === 'ok') {
      if (isArmed()) checkArea(USER_ZOOM);
      centreOnce();
    }
    offerPicker();
  });

  /** Centres the map on the first usable fix that is in the current area. */
  function centreOnce(): void {
    if (focusedOnUser) return;
    const { area } = store.getState();
    const position = usablePosition();
    if (area === null || position === null || detectArea(position, area) !== area) return;
    focusedOnUser = true;
    map.focus(position, USER_ZOOM);
  }

  return {
    store,
    refresh,
    destroy(): void {
      if (destroyed) return;
      destroyed = true;
      abortActive();
      clearInterval(tick);
      if (noticeTimer !== null) clearTimeout(noticeTimer);
      deps.win.removeEventListener('online', onOnline);
      deps.win.removeEventListener('offline', onOffline);
      deps.doc.removeEventListener('visibilitychange', onVisibility);
      unsubscribe();
      stopGeo();
      map.destroy();
    },
  };
}

function samePos(a: LatLon | null, b: LatLon | null): boolean {
  if (a === null || b === null) return a === b;
  return a.lat === b.lat && a.lon === b.lon;
}
