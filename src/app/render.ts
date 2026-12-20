import type { AppState, Component, LatLon, Station, StationListItem } from '../types';
import type { MapView } from '../map/mapView';
import { areaById, groupsPins, timeZoneOf, type AreaId, type AreaMode } from '../data/areas';
import { haversineKm } from '../domain/geo';
import { openStatus } from '../domain/hours';
import { fuelById } from '../fuels';
import { availableFuels, effectiveSort, listItems, markerModels, selectedStation } from '../state/selectors';
import type { ControlsProps } from '../ui/controls';
import type { StationDetailProps } from '../ui/stationDetail';
import type { StationListProps } from '../ui/stationList';

interface PickerState {
  open: boolean;
  current: AreaId | null;
  mode: AreaMode;
}

export interface RenderParts {
  map: MapView;
  fuelFilter: Component<{ fuels: ReturnType<typeof availableFuels>; selected: AppState['fuel'] }>;
  controls: Component<ControlsProps>;
  picker: Component<PickerState & { showAuto: boolean }>;
  sheet: Component<{ snap: AppState['sheet'] }> & { body: HTMLElement };
  list: Component<StationListProps>;
  detail: Component<StationDetailProps>;
  platform: StationDetailProps['platform'];
  notice: () => string | null;
  isPickerOpen: () => boolean;
  isDestroyed: () => boolean;
}

export interface Renderer {
  render(s: AppState): void;
  /** The picker rebuilds its options on update, which would drop keyboard focus on every tick. */
  renderPicker(s: AppState): void;
}

/** What the markers are made from: a change in any of these redraws them. */
const markerInputs = (s: AppState): unknown[] => [s.stations, s.fuel, s.query, s.scope, s.favorites, s.selectedId];

export function samePos(a: LatLon | null, b: LatLon | null): boolean {
  if (a === null || b === null) return a === b;
  return a.lat === b.lat && a.lon === b.lon;
}

function samePicker(a: PickerState | null, b: PickerState): boolean {
  return a !== null && a.open === b.open && a.current === b.current && a.mode === b.mode;
}

export function controlsProps(s: AppState, notice: string | null): ControlsProps {
  return {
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
    areaName: areaNameOf(s),
    timeZone: timeZoneOf(s.area),
  };
}

function areaNameOf(s: AppState): string | null {
  return s.area === null ? null : areaById(s.area).name;
}

function distanceTo(s: AppState, station: Station): number | null {
  return s.geo.position ? haversineKm(s.geo.position, { lat: station.lat, lon: station.lon }) : null;
}

/** The detail of `selected`, reusing what the list already worked out for it when it is listed. */
export function detailProps(
  s: AppState,
  items: StationListItem[],
  selected: Station,
  platform: StationDetailProps['platform'],
): StationDetailProps {
  const item = items.find((i) => i.station.id === selected.id);
  return {
    station: selected,
    selectedFuel: s.fuel,
    distanceKm: item ? item.distanceKm : distanceTo(s, selected),
    openState: item ? item.openState : openStatus(selected.hours, s.now, timeZoneOf(s.area)),
    platform,
    isFavorite: s.favorites.includes(selected.id),
  };
}

export function listProps(s: AppState, items: StationListItem[]): StationListProps {
  return {
    status: s.status,
    lastError: s.lastError,
    items,
    query: s.query,
    scope: s.scope,
    favoriteTotal: s.favorites.length,
    favoriteInArea: s.stations.filter((x) => s.favorites.includes(x.id)).length,
    areaName: areaNameOf(s),
    locating: s.area === null && s.geo.status === 'pending',
    fuel: fuelById(s.fuel),
    sortBy: effectiveSort(s),
    canSortByDistance: s.geo.position !== null,
    geoStatus: s.geo.status,
  };
}

export function createRenderer(p: RenderParts): Renderer {
  const { map, sheet } = p;
  let prevMarkers: unknown[] | null = null;
  let prevGeo: { position: LatLon | null; accuracyM: number | null } | null = null;
  let prevPicker: PickerState | null = null;
  let mounted: 'list' | 'detail' | null = null;

  function renderMarkers(s: AppState, items: StationListItem[]): void {
    const inputs = markerInputs(s);
    if (prevMarkers !== null && inputs.every((x, i) => x === prevMarkers![i])) return;
    prevMarkers = inputs;
    map.setStations(markerModels(items, s.selectedId), groupsPins(s.area));
  }

  function renderUser(s: AppState): void {
    const { position, accuracyM } = s.geo;
    if (prevGeo !== null && samePos(position, prevGeo.position) && accuracyM === prevGeo.accuracyM) return;
    // Before the first fix there is nothing to clear.
    if (prevGeo !== null || position !== null) map.setUserPosition(position, accuracyM);
    prevGeo = { position, accuracyM };
  }

  function renderPicker(s: AppState): void {
    const next = { open: p.isPickerOpen(), current: s.area, mode: s.areaMode };
    if (samePicker(prevPicker, next)) return;
    prevPicker = next;
    p.picker.update({ ...next, showAuto: true });
  }

  function mount(which: 'list' | 'detail', el: HTMLElement): void {
    if (mounted === which) return;
    sheet.body.replaceChildren(el);
    mounted = which;
  }

  function renderSheetBody(s: AppState, items: StationListItem[]): void {
    const selected = selectedStation(s);
    if (selected) {
      p.detail.update(detailProps(s, items, selected, p.platform));
      mount('detail', p.detail.el);
    } else {
      p.list.update(listProps(s, items));
      mount('list', p.list.el);
    }
  }

  function render(s: AppState): void {
    if (p.isDestroyed()) return;
    const items = listItems(s);
    renderMarkers(s, items);
    renderUser(s);
    p.fuelFilter.update({ fuels: availableFuels(s.stations, s.fuel), selected: s.fuel });
    p.controls.update(controlsProps(s, p.notice()));
    renderPicker(s);
    sheet.update({ snap: s.sheet });
    renderSheetBody(s, items);
  }

  return { render, renderPicker };
}
