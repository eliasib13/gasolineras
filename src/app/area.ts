import type { AppState, GeoState, LatLon } from '../types';
import type { MapView } from '../map/mapView';
import type { Store } from '../state/store';
import { areaById, type AreaId, type AreaMode } from '../data/areas';
import { detectArea } from '../geo/detectArea';
import { S } from '../ui/strings';
import type { Notice } from './notice';

const MAX_ACCURACY_M = 30_000;
export const USER_ZOOM = 13;
const LOCATE_ZOOM = 15;

/** What checking the area decided: until when to keep checking, and the area to switch to, if any. */
export interface AreaCheck {
  armedUntil: number | null;
  switchTo: { area: AreaId; position: LatLon } | null;
}

/** The last position, unless it is too vague to place the user. */
export function usablePosition(geo: GeoState): LatLon | null {
  return geo.accuracyM !== null && geo.accuracyM > MAX_ACCURACY_M ? null : geo.position;
}

/**
 * Whether the last known position calls for another area. Null: nothing to decide (the mode is
 * not automatic, or there is no usable position), so the check stays armed as it was.
 */
export function areaCheck(
  s: Pick<AppState, 'area' | 'areaMode' | 'online'>,
  position: LatLon | null,
  pickerOpen: boolean,
  hasCache: (area: AreaId) => boolean,
): AreaCheck | null {
  if (s.areaMode !== 'auto' || position === null) return null;
  // Never change under someone who is choosing.
  if (pickerOpen) return { armedUntil: Infinity, switchTo: null };
  const found = detectArea(position, s.area);
  if (found === null || found === s.area) {
    // Without an area there is nothing to protect from a change, so keep looking.
    return { armedUntil: s.area === null ? Infinity : null, switchTo: null };
  }
  if (!s.online && !hasCache(found)) return { armedUntil: Infinity, switchTo: null };
  return { armedUntil: null, switchTo: { area: found, position } };
}

/** Without an area, and with no way to find it now, the user has to choose one. */
export function shouldOfferPicker(s: Pick<AppState, 'area' | 'online' | 'geo'>, offered: boolean): boolean {
  // Offline there is nothing to show for any area.
  return s.area === null && !offered && s.online && s.geo.status !== 'pending';
}

/** Where to centre the map on the user: only a position inside the current area. */
export function centreTarget(area: AreaId | null, position: LatLon | null): LatLon | null {
  return area !== null && position !== null && detectArea(position, area) === area ? position : null;
}

/** The state of a newly chosen area, before its prices arrive. */
function emptyArea(area: AreaId, areaMode: AreaMode): Partial<AppState> {
  return {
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
  };
}

export interface AreaFlow {
  isPickerOpen(): boolean;
  /** Checks the area if a check is still due. */
  recheck(): void;
  /**
   * The only place where the area changes by itself: checks the last known position and switches
   * when it is in another area. Does nothing unless the mode is automatic. Returns whether it switched.
   */
  checkArea(zoom: number): boolean;
  /** Keeps the check armed for at least `ms` from now. */
  armFor(ms: number): void;
  locate(): void;
  openPicker(): void;
  /** Opens the list once when the user has to choose. Call it after checking the area. */
  offerPicker(): void;
  /** Centres the map on the first usable fix that is in the current area. */
  centreOnce(): void;
  picker: { onSelect(id: string): void; onAuto(): void; onClose(): void };
}

export function createAreaFlow(ctx: {
  store: Store<AppState>;
  map: MapView;
  now: () => Date;
  notice: Notice;
  cachedPatch: (area: AreaId) => Partial<AppState> | null;
  persistPrefs(): void;
  refresh(): Promise<void>;
  abortRefresh(): void;
  renderPicker(): void;
}): AreaFlow {
  const { store, map, notice } = ctx;
  let focusedOnUser = false;
  let pickerOpen = false;
  // The list opens by itself at most once, and never after the user has opened it.
  let pickerOffered = false;
  // Until when the next usable fix is checked for a change of area. Infinity: no limit; null: not checked.
  let armedUntil: number | null = Infinity;

  const isArmed = (): boolean => armedUntil !== null && ctx.now().getTime() <= armedUntil;

  function checkArea(zoom: number): boolean {
    const s = store.getState();
    const check = areaCheck(s, usablePosition(s.geo), pickerOpen, (a) => ctx.cachedPatch(a) !== null);
    if (check === null) return false;
    armedUntil = check.armedUntil;
    if (check.switchTo === null) return false;
    focusedOnUser = true;
    setArea(check.switchTo.area, 'auto', { position: check.switchTo.position, zoom });
    return true;
  }

  function recheck(): void {
    if (isArmed()) checkArea(USER_ZOOM);
  }

  /** `user` is given when the area follows the location: the map goes to the user instead of the whole area. */
  function setArea(area: AreaId, areaMode: AreaMode, user?: { position: LatLon; zoom: number }): void {
    if (area === store.getState().area) {
      store.setState({ areaMode });
      ctx.persistPrefs();
      return;
    }
    ctx.abortRefresh();
    notice.set(user ? S.areaSwitched(areaById(area).name) : null);
    store.setState({ ...emptyArea(area, areaMode), ...ctx.cachedPatch(area) });
    ctx.persistPrefs();
    // One move only: Leaflet can ignore a second one while the first is animating.
    if (user) map.focus(user.position, user.zoom);
    else map.fitArea(areaById(area).bounds);
    void ctx.refresh();
  }

  function locate(): void {
    const { geo } = store.getState();
    if (geo.position) {
      if (!checkArea(LOCATE_ZOOM)) map.focus(geo.position, LOCATE_ZOOM);
    } else if (geo.status === 'denied') {
      notice.show(S.locationDeniedHelp);
    }
  }

  function openPicker(): void {
    pickerOpen = true;
    pickerOffered = true;
    ctx.renderPicker();
  }

  function centreOnce(): void {
    if (focusedOnUser) return;
    const s = store.getState();
    const target = centreTarget(s.area, usablePosition(s.geo));
    if (target === null) return;
    focusedOnUser = true;
    map.focus(target, USER_ZOOM);
  }

  const picker = {
    onSelect(id: string): void {
      pickerOpen = false;
      setArea(id as AreaId, 'fixed');
      ctx.renderPicker();
    },
    onAuto(): void {
      pickerOpen = false;
      store.setState({ areaMode: 'auto' });
      ctx.persistPrefs();
      armedUntil = Infinity;
      checkArea(USER_ZOOM);
      const { status } = store.getState().geo;
      if (status === 'denied' || status === 'unsupported') notice.show(S.autoNeedsLocation);
    },
    onClose(): void {
      pickerOpen = false;
      ctx.renderPicker();
      recheck();
    },
  };

  return {
    isPickerOpen: () => pickerOpen,
    recheck,
    checkArea,
    armFor(ms: number): void {
      armedUntil = Math.max(armedUntil ?? 0, ctx.now().getTime() + ms);
    },
    locate,
    openPicker,
    offerPicker(): void {
      if (shouldOfferPicker(store.getState(), pickerOffered)) openPicker();
    },
    centreOnce,
    picker,
  };
}
