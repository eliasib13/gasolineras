import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import './map.css';
import type { LatLon, MarkerViewModel } from '../types';
import type { Bounds } from '../domain/geo';
import { SPAIN_BOUNDS } from '../data/areas';
import { createMarkerElement } from './markers';
import { createPinGroups } from './pinGroups';
import type { StorageLike } from '../state/preferences';
import { S } from '../ui/strings';
import { OSM_ATTRIBUTION, getTileStyles, loadTileStyleId, saveTileStyleId, isTileStyleId, type TileStyle } from './tileStyles';

export interface MapView {
  /** With `grouped`, pins without clear space between them are grouped, except the selected one. */
  setStations(markers: MarkerViewModel[], grouped?: boolean): void;
  setUserPosition(pos: LatLon | null, accuracyM: number | null): void;
  focus(pos: LatLon, zoom?: number): void;
  fitArea(bounds: Bounds): void;
  onMarkerClick(cb: (id: string) => void): void;
  invalidateSize(): void;
  destroy(): void;
  getCenter(): LatLon;
  getZoom(): number;
}

const USER_COLOR = '#1a73e8';

type MapViewOpts = {
  tileUrl?: string;
  animate?: boolean;
  bottomInset?: () => number;
  storage?: StorageLike | null;
  cartoKey?: string | null;
  bounds?: Bounds;
};

/** The given tile URL, or the tile styles with a switcher that remembers the choice. */
function addTiles(map: L.Map, opts: MapViewOpts | undefined): void {
  if (opts?.tileUrl) {
    L.tileLayer(opts.tileUrl, { maxZoom: 19, attribution: OSM_ATTRIBUTION }).addTo(map);
    return;
  }
  const storage = opts?.storage ?? null;
  const styles = getTileStyles(opts?.cartoKey);
  const selected = loadTileStyleId(storage, styles);
  const byLabel: Record<string, L.TileLayer> = {};
  const idByLayer = new Map<L.Layer, string>();
  for (const st of styles) {
    const layer = styleLayer(st);
    byLabel[st.label] = layer;
    idByLayer.set(layer, st.id);
    if (st.id === selected) layer.addTo(map);
  }
  if (styles.length > 1) addStyleSwitcher(map, byLabel, (layer) => {
    const id = idByLayer.get(layer);
    if (isTileStyleId(id)) saveTileStyleId(storage, id);
  });
}

function styleLayer(st: TileStyle): L.TileLayer {
  const layerOpts: L.TileLayerOptions = { maxZoom: st.maxZoom, attribution: st.attribution };
  if (st.subdomains !== undefined) layerOpts.subdomains = st.subdomains;
  if (st.maxNativeZoom !== undefined) layerOpts.maxNativeZoom = st.maxNativeZoom;
  return L.tileLayer(st.url, layerOpts);
}

function addStyleSwitcher(map: L.Map, byLabel: Record<string, L.TileLayer>, onChange: (layer: L.Layer) => void): void {
  const control = L.control.layers(byLabel, undefined, { position: 'bottomright', collapsed: true }).addTo(map);
  const toggle = control.getContainer()?.querySelector('.leaflet-control-layers-toggle');
  toggle?.setAttribute('aria-label', S.mapStyle);
  toggle?.setAttribute('title', S.mapStyle);
  map.on('baselayerchange', (e: L.LayersControlEvent) => onChange(e.layer));
}

/** The bottom inset, as a usable number of pixels. */
function safeInset(bottomInset: (() => number) | undefined): number {
  const v = bottomInset?.() ?? 0;
  return Number.isFinite(v) && v > 0 ? v : 0;
}

function createPin(vm: MarkerViewModel, onClick: (id: string) => void): L.Marker {
  const marker = L.marker([vm.lat, vm.lon], {
    icon: L.divIcon({
      html: createMarkerElement(vm),
      className: 'price-pin-wrap',
      iconSize: undefined,
      iconAnchor: [24, 14],
    }),
    keyboard: true,
    title: vm.label,
    riseOnHover: true,
    zIndexOffset: vm.selected ? 1000 : vm.cheapest ? 500 : 0,
    cheapest: vm.cheapest,
    tier: vm.tier,
    price: vm.price,
  });
  marker.on('click', () => onClick(vm.id));
  // Leaflet 1.9 does not turn Enter into a click.
  marker.on('keypress', (e: L.LeafletKeyboardEvent) => {
    if (e.originalEvent.key === 'Enter') onClick(vm.id);
  });
  return marker;
}

/** The user's dot, with a ring for the accuracy when it is good enough to mean something. */
function createUserMarker(map: L.Map): (pos: LatLon | null, accuracyM: number | null) => void {
  let dot: L.CircleMarker | null = null;
  let ring: L.Circle | null = null;

  function clearRing(): void {
    ring?.remove();
    ring = null;
  }

  function placeDot(ll: L.LatLngExpression): L.CircleMarker {
    if (dot) return dot.setLatLng(ll);
    dot = L.circleMarker(ll, {
      radius: 8, color: '#ffffff', weight: 3, fillColor: USER_COLOR, fillOpacity: 1, className: 'user-dot',
    }).addTo(map);
    return dot;
  }

  function placeRing(ll: L.LatLngExpression, accuracyM: number, front: L.CircleMarker): void {
    if (ring) {
      ring.setLatLng(ll);
      ring.setRadius(accuracyM);
      return;
    }
    ring = L.circle(ll, {
      radius: accuracyM, color: USER_COLOR, weight: 1, fillColor: USER_COLOR, fillOpacity: 0.12, interactive: false,
    }).addTo(map);
    front.bringToFront();
  }

  return (pos, accuracyM) => {
    if (!pos) {
      dot?.remove();
      dot = null;
      clearRing();
      return;
    }
    const ll: L.LatLngExpression = [pos.lat, pos.lon];
    const placed = placeDot(ll);
    if (accuracyM !== null && accuracyM < 2000) placeRing(ll, accuracyM, placed);
    else clearRing();
  };
}

export function createMapView(container: HTMLElement, opts?: MapViewOpts): MapView {
  const animate = opts?.animate ?? true;
  const map = L.map(container, { zoomControl: false, attributionControl: true, tap: true } as L.MapOptions);
  addTiles(map, opts);
  const pins = L.layerGroup().addTo(map);
  let groups: L.MarkerClusterGroup | null = null;
  let clickCb: ((id: string) => void) | null = null;
  const onPinClick = (id: string): void => clickCb?.(id);
  const setUserPosition = createUserMarker(map);
  const inset = (): number => safeInset(opts?.bottomInset);

  function fitArea(bounds: Bounds): void {
    map.fitBounds(
      [[bounds.south, bounds.west], [bounds.north, bounds.east]],
      { paddingTopLeft: [16, 16], paddingBottomRight: [16, 16 + inset()], animate },
    );
  }
  fitArea(opts?.bounds ?? SPAIN_BOUNDS);

  return {
    setStations(markers, grouped = false) {
      pins.clearLayers();
      groups?.clearLayers();
      const toGroup: L.Marker[] = [];
      for (const vm of markers) {
        const marker = createPin(vm, onPinClick);
        if (grouped && !vm.selected) toGroup.push(marker);
        else pins.addLayer(marker);
      }
      if (toGroup.length > 0) {
        groups ??= createPinGroups({ animate, bottomInset: inset }).addTo(map);
        groups.addLayers(toGroup);
      }
    },
    setUserPosition,
    focus(pos, zoom = 15) {
      const off = inset() / 2;
      let center: L.LatLngExpression = [pos.lat, pos.lon];
      if (off > 0) center = map.unproject(map.project(center, zoom).add([0, off]), zoom);
      // Without animation, reset avoids Leaflet's whole-pixel pan rounding.
      map.setView(center, zoom, off > 0 && !animate ? ({ animate, reset: true } as L.ZoomPanOptions) : { animate });
    },
    fitArea,
    onMarkerClick(cb) {
      clickCb = cb;
    },
    invalidateSize() {
      map.invalidateSize();
    },
    destroy() {
      map.remove();
    },
    getCenter() {
      const c = map.getCenter();
      return { lat: c.lat, lon: c.lng };
    },
    getZoom() {
      return map.getZoom();
    },
  };
}
