import type { AppState, StationsResult } from './types';
import type { MapView } from './map/mapView';
import type { StorageLike } from './state/preferences';
import type { Store } from './state/store';
import { areaById, SPAIN_BOUNDS, type AreaId } from './data/areas';
import type { Bounds } from './domain/geo';
import { watchUserLocation } from './geo/location';
import { loadFavorites, saveFavorites, toggleFavorite } from './state/favorites';
import { initialArea } from './state/initialArea';
import { loadPrefs, savePrefs } from './state/preferences';
import { createStore, initialState } from './state/store';
import { createAreaPicker } from './ui/areaPicker';
import { createBottomSheet } from './ui/bottomSheet';
import { createControls } from './ui/controls';
import { h } from './ui/dom';
import { createFuelFilter } from './ui/fuelFilter';
import { createStationDetail } from './ui/stationDetail';
import { createStationList } from './ui/stationList';
import { createAreaFlow, USER_ZOOM } from './app/area';
import { createNotice } from './app/notice';
import { cachedPatch, createRefresher } from './app/refresh';
import { createRenderer } from './app/render';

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

const TICK_MS = 30_000;
const NOTICE_MS = 6_000;
const STALE_MS = 30 * 60_000;
const RETURN_CHECK_MS = 30_000;

/** Whether coming back online calls for a new load: the last one failed or only saved prices are shown. */
function needsReload(s: AppState): boolean {
  return s.lastError !== null || s.status === 'error' || s.dataSource === 'cache';
}

/** Whether the prices are old enough to load again; never loaded counts, unless a load is under way. */
function isStale(s: AppState, nowMs: number): boolean {
  return s.fetchedAt === null ? !s.refreshing : nowMs - s.fetchedAt.getTime() > STALE_MS;
}

export function createApp(deps: AppDeps): App {
  const { storage } = deps;
  const prefs = loadPrefs(storage);
  const start = initialArea(storage);
  const store = createStore<AppState>(
    initialState({ ...prefs, ...start }, deps.now(), deps.isOnline(), loadFavorites(storage)),
  );
  const cached = (area: AreaId): Partial<AppState> | null => cachedPatch(storage, area);
  // An existing user without a saved area: keep the one just decided.
  if (start.area !== null && prefs.area === undefined) persistPrefs();

  if (start.area !== null) store.setState(cached(start.area) ?? {});

  let destroyed = false;
  const isDestroyed = (): boolean => destroyed;
  const notice = createNotice(NOTICE_MS, () => renderer.render(store.getState()));
  const requests = createRefresher({ store, storage, fetchStations: deps.fetchStations, isDestroyed });
  const refresh = requests.refresh;

  // ---- DOM ----
  const mapEl = h('div', { class: 'map' });

  const fuelFilter = createFuelFilter({ onSelect: (fuel) => setPref({ fuel }) });
  const topBar = h('div', { class: 'top-bar' }, fuelFilter.el);

  const controls = createControls({
    onRefresh: () => void refresh(),
    onLocate: () => area.locate(),
    onArea: () => area.openPicker(),
  });

  const sheet = createBottomSheet({ onSnapChange: (sheet) => store.setState({ sheet }) });

  const list = createStationList({
    onSelect: select,
    onSort: (sortBy) => setPref({ sortBy }),
    onScope: (scope) => setPref({ scope }),
    onToggleFavorite: toggleFav,
    onRetry: () => void refresh(),
    onChooseArea: () => area.openPicker(),
    onSearch: (query) => store.setState({ query }),
    onSearchFocus: () => {
      if (store.getState().sheet === 'peek') store.setState({ sheet: 'half' });
    },
  });
  const detail = createStationDetail({
    onBack: () => store.setState({ selectedId: null }),
    onToggleFavorite: toggleFav,
  });

  const picker = createAreaPicker({
    onSelect: (id) => area.picker.onSelect(id),
    onAuto: () => area.picker.onAuto(),
    onClose: () => area.picker.onClose(),
  });

  deps.root.append(mapEl, topBar, controls.el, sheet.el, picker.el);
  const map = deps.createMapView(mapEl, {
    bottomInset: () => sheet.coveredHeight(store.getState().sheet),
    storage,
    bounds: start.area === null ? SPAIN_BOUNDS : areaById(start.area).bounds,
  });

  const renderer = createRenderer({
    map, fuelFilter, controls, picker, sheet, list, detail,
    platform: deps.platform,
    notice: () => notice.text,
    isPickerOpen: () => area.isPickerOpen(),
    isDestroyed,
  });

  const area = createAreaFlow({
    store, map, notice,
    now: deps.now,
    cachedPatch: cached,
    persistPrefs,
    refresh,
    abortRefresh: requests.abort,
    renderPicker: () => renderer.renderPicker(store.getState()),
  });

  function persistPrefs(): void {
    const s = store.getState();
    savePrefs(storage, { fuel: s.fuel, sortBy: s.sortBy, scope: s.scope, area: s.area, areaMode: s.areaMode });
  }

  function setPref(patch: Partial<Pick<AppState, 'fuel' | 'sortBy' | 'scope'>>): void {
    store.setState(patch);
    persistPrefs();
  }

  function toggleFav(id: string): void {
    const favorites = toggleFavorite(store.getState().favorites, id);
    store.setState({ favorites });
    saveFavorites(storage, favorites);
  }

  function select(id: string): void {
    const s = store.getState();
    const station = s.stations.find((x) => x.id === id);
    if (!station) return;
    store.setState({ selectedId: id, sheet: s.sheet === 'peek' ? 'half' : s.sheet });
    map.focus({ lat: station.lat, lon: station.lon });
  }

  const unsubscribe = store.subscribe((s, prev) => {
    renderer.render(s);
    if (s.sheet !== prev.sheet) {
      requestAnimationFrame(() => {
        if (!destroyed) map.invalidateSize();
      });
    }
  });

  map.onMarkerClick(select);
  renderer.render(store.getState());

  // ---- events ----
  const tick = setInterval(() => store.setState({ now: deps.now() }), TICK_MS);

  const onOnline = (): void => {
    store.setState({ online: true });
    area.recheck();
    area.offerPicker();
    if (needsReload(store.getState())) void refresh();
  };
  const onOffline = (): void => store.setState({ online: false });
  const onVisibility = (): void => {
    if (deps.doc.visibilityState !== 'visible') return;
    area.checkArea(USER_ZOOM);
    area.armFor(RETURN_CHECK_MS);
    if (isStale(store.getState(), deps.now().getTime())) void refresh();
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
      area.recheck();
      area.centreOnce();
    }
    area.offerPicker();
  });

  return {
    store,
    refresh,
    destroy(): void {
      if (destroyed) return;
      destroyed = true;
      requests.abort();
      clearInterval(tick);
      notice.stop();
      deps.win.removeEventListener('online', onOnline);
      deps.win.removeEventListener('offline', onOffline);
      deps.doc.removeEventListener('visibilitychange', onVisibility);
      unsubscribe();
      stopGeo();
      map.destroy();
    },
  };
}
