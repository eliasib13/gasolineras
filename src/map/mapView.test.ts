import { describe, it, expect, vi, beforeEach, afterEach, onTestFinished } from 'vitest';
import L from 'leaflet';
import { createMapView } from './mapView';
import type { MapView } from './mapView';
import type { MarkerViewModel } from '../types';
import { OSM_ATTRIBUTION } from './tileStyles';
import { SPAIN_BOUNDS } from '../data/areas';
import { replaceMatchMedia } from '../test/matchMedia';

// Assumed API (src/map/mapView.ts):
//   fitArea(bounds: Bounds): void           (replaces fitTenerife)
//   createMapView(container, { bounds?: Bounds, ... })   first view; default SPAIN_BOUNDS
//   setStations(markers, grouped = false)   grouped: all but the selected pin go to a pin group
// A group's icon element has class `pin-group` (+ `pin-group--cheapest`); its count is the text of a child
// `.pin-group__count` and its lowest price (formatPriceShort) the text of a child `.pin-group__price` with aria-hidden="true".
// Markers carry `tier`, `price` (number from MarkerViewModel.price) and `cheapest` in their options; a group
// takes class `pin-group--tN` of its lowest-priced child and aria-label S.pinGroup(n, formatPrice(lowest), cheapest).
// Markers carry `cheapest` in their options. Enter (keydown/keypress) on a pin calls the click callback once.
const TF = { south: 28.0, west: -16.95, north: 28.6, east: -16.1 };
const TF_LATLNGS = [[28.0, -16.95], [28.6, -16.1]];

function vm(id: string, over: Partial<MarkerViewModel> = {}): MarkerViewModel {
  return { id, lat: 28.1 + Number(id) * 0.01, lon: -16.7, label: '1,5' + id, tier: 't3', price: Number('1.5' + id), selected: false, cheapest: false, ...over };
}

let div: HTMLDivElement;
let view: MapView | null;

beforeEach(() => {
  // jsdom lacks SVG feature detection; make Leaflet pick the SVG renderer.
  const proto = (window as unknown as { SVGSVGElement: { prototype: Record<string, unknown> } }).SVGSVGElement.prototype;
  if (!proto.createSVGRect) proto.createSVGRect = () => ({});
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(400);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(600);
  div = document.createElement('div');
  document.body.appendChild(div);
  view = null;
});

afterEach(() => {
  vi.restoreAllMocks();
  try { view?.destroy(); } catch { /* ignore */ }
  div.remove();
});

function make(opts?: { animate?: boolean; cartoKey?: string | null }): MapView {
  view = createMapView(div, { animate: false, cartoKey: 'k', ...opts });
  return view;
}

describe('createMapView', () => {
  it('creates a leaflet container with OpenStreetMap and CARTO attribution', () => {
    make();
    expect(div.classList.contains('leaflet-container')).toBe(true);
    const text = div.querySelector('.leaflet-control-attribution')?.textContent;
    expect(text).toContain('OpenStreetMap');
    expect(text).toContain('CARTO');
  });

  it('setStations renders one pin per marker and replaces old ones', () => {
    const v = make();
    v.setStations([vm('1'), vm('2'), vm('3')]);
    expect(div.querySelectorAll('.leaflet-marker-pane .price-pin').length).toBe(3);
    v.setStations([vm('4')]);
    const pins = div.querySelectorAll('.leaflet-marker-pane .price-pin');
    expect(pins.length).toBe(1);
    expect(pins[0]?.textContent).toBe('1,54');
  });

  it('invokes onMarkerClick with the marker id when a pin is clicked', () => {
    const v = make();
    const cb = vi.fn();
    v.onMarkerClick(cb);
    v.setStations([vm('1'), vm('2')]);
    const pins = div.querySelectorAll('.leaflet-marker-pane .price-pin');
    const second = Array.from(pins).find((p) => p.textContent === '1,52')!;
    second.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(cb).toHaveBeenCalledTimes(1);
    expect(cb).toHaveBeenCalledWith('2');
  });

  it('setUserPosition adds a user dot and accuracy circle, updates in place, and removes on null', () => {
    const v = make();
    v.setUserPosition({ lat: 28.4, lon: -16.3 }, 30);
    expect(div.querySelectorAll('.user-dot').length).toBe(1);
    expect(div.querySelectorAll('.leaflet-overlay-pane path').length).toBe(2);
    v.setUserPosition({ lat: 28.3, lon: -16.4 }, 40);
    expect(div.querySelectorAll('.user-dot').length).toBe(1);
    expect(div.querySelectorAll('.leaflet-overlay-pane path').length).toBe(2);
    v.setUserPosition(null, null);
    expect(div.querySelectorAll('.user-dot').length).toBe(0);
    expect(div.querySelectorAll('.leaflet-overlay-pane path').length).toBe(0);
  });

  it('setUserPosition with accuracy >= 2000 shows no accuracy circle', () => {
    const v = make();
    v.setUserPosition({ lat: 28.4, lon: -16.3 }, 5000);
    expect(div.querySelectorAll('.user-dot').length).toBe(1);
    expect(div.querySelectorAll('.leaflet-overlay-pane path').length).toBe(1);
  });

  it('destroy removes leaflet content without throwing', () => {
    const v = make();
    v.setStations([vm('1')]);
    expect(() => v.destroy()).not.toThrow();
    expect(div.querySelector('.leaflet-pane')).toBeNull();
    view = null;
  });

  it('focus moves the center and zoom (animate false)', () => {
    const v = make();
    v.focus({ lat: 28.3, lon: -16.5 }, 14);
    expect(Math.abs(v.getCenter().lat - 28.3)).toBeLessThan(1e-6);
    expect(Math.abs(v.getCenter().lon - -16.5)).toBeLessThan(1e-6);
    expect(v.getZoom()).toBe(14);
  });

  describe('bottomInset (panel-aware centring)', () => {
    const target = { lat: 28.3, lon: -16.5 };
    const proj = (lat: number, lon: number, z: number) => L.CRS.EPSG3857.latLngToPoint(L.latLng(lat, lon), z);

    function makeInset(bottomInset?: () => number): MapView {
      view = createMapView(div, { animate: false, bottomInset, cartoKey: 'k' });
      return view;
    }

    it('focus with inset 200 puts the target 100px above the container centre', () => {
      const v = makeInset(() => 200);
      v.focus(target, 14);
      const c = v.getCenter();
      const pc = proj(c.lat, c.lon, 14);
      const pt = proj(target.lat, target.lon, 14);
      expect(pc.x - pt.x).toBeCloseTo(0, 3);
      expect(pc.y - pt.y).toBeCloseTo(100, 3);
      expect(c.lat).toBeLessThan(target.lat);
      expect(v.getZoom()).toBe(14);
    });

    it('focus uses the default zoom 15 with an inset', () => {
      const v = makeInset(() => 100);
      v.focus(target);
      expect(v.getZoom()).toBe(15);
      const c = v.getCenter();
      expect(proj(c.lat, c.lon, 15).y - proj(target.lat, target.lon, 15).y).toBeCloseTo(50, 3);
    });

    it.each([
      ['0', () => 0],
      ['undefined option', undefined],
      ['NaN', () => NaN],
      ['negative', () => -50],
    ])('focus with inset %s centres exactly on the target', (_name, fn) => {
      const v = makeInset(fn as (() => number) | undefined);
      v.focus(target, 14);
      expect(v.getCenter().lat).toBeCloseTo(target.lat, 6);
      expect(v.getCenter().lon).toBeCloseTo(target.lon, 6);
    });

    it('reads the inset at call time', () => {
      let inset = 0;
      const v = makeInset(() => inset);
      v.focus(target, 14);
      expect(v.getCenter().lat).toBeCloseTo(target.lat, 6);
      inset = 200;
      v.focus(target, 14);
      const c = v.getCenter();
      expect(proj(c.lat, c.lon, 14).y - proj(target.lat, target.lon, 14).y).toBeCloseTo(100, 3);
    });

    it('fitArea passes the bounds and adds the inset to the bottom-right padding, read at call time', () => {
      let inset = 0;
      const fit = vi.spyOn(L.Map.prototype, 'fitBounds').mockImplementation(function (this: L.Map) { return this; });
      const v = makeInset(() => inset);
      inset = 148;
      v.fitArea(TF);
      expect(fit.mock.calls[1]![0]).toEqual(TF_LATLNGS);
      expect(fit.mock.calls[1]![1]).toEqual({ paddingTopLeft: [16, 16], paddingBottomRight: [16, 164], animate: false });
      inset = 0;
      v.fitArea(SPAIN_BOUNDS);
      expect(fit.mock.calls[2]![0]).toEqual([[SPAIN_BOUNDS.south, SPAIN_BOUNDS.west], [SPAIN_BOUNDS.north, SPAIN_BOUNDS.east]]);
      expect(fit.mock.calls[2]![1]).toEqual({ paddingTopLeft: [16, 16], paddingBottomRight: [16, 16], animate: false });
    });

    it.each([['NaN', NaN], ['negative', -20]])('fitArea treats %s inset as 0', (_n, val) => {
      const fit = vi.spyOn(L.Map.prototype, 'fitBounds').mockImplementation(function (this: L.Map) { return this; });
      const v = makeInset(() => val);
      v.fitArea(TF);
      expect(fit.mock.calls[1]![1]).toEqual({ paddingTopLeft: [16, 16], paddingBottomRight: [16, 16], animate: false });
    });

    it('the first view uses the bounds option, or Spain without it', () => {
      const fit = vi.spyOn(L.Map.prototype, 'fitBounds').mockImplementation(function (this: L.Map) { return this; });
      view = createMapView(div, { animate: false, cartoKey: 'k', bounds: TF });
      expect(fit.mock.calls[0]![0]).toEqual(TF_LATLNGS);
      view.destroy();
      view = createMapView(div, { animate: false, cartoKey: 'k' });
      expect(fit.mock.calls[1]![0]).toEqual([[SPAIN_BOUNDS.south, SPAIN_BOUNDS.west], [SPAIN_BOUNDS.north, SPAIN_BOUNDS.east]]);
    });

    it('fitArea moves the real view to the area', () => {
      const v = makeInset(undefined);
      v.fitArea(TF);
      expect(Math.abs(v.getCenter().lat - 28.3)).toBeLessThan(0.05);
      expect(v.getZoom()).toBeGreaterThan(8);
    });
  });

  describe('mutation coverage', () => {
    it('uses the Voyager tile URL by default and a custom one when given', () => {
      const spy = vi.spyOn(L, 'tileLayer');
      view = createMapView(div, { cartoKey: 'k' });
      expect(spy.mock.calls[0]![0]).toBe('https://basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}.png?key=k');
      view.destroy();
      view = null;
      spy.mockClear();
      const div2 = document.createElement('div');
      document.body.appendChild(div2);
      const v2 = createMapView(div2, { tileUrl: 'https://example.test/{z}/{x}/{y}.png' });
      expect(spy).toHaveBeenCalledTimes(1);
      expect(spy.mock.calls[0]![0]).toBe('https://example.test/{z}/{x}/{y}.png');
      v2.destroy();
      div2.remove();
    });

    it('animate defaults to true and is passed to fitBounds and setView', () => {
      const fit = vi.spyOn(L.Map.prototype, 'fitBounds').mockImplementation(function (this: L.Map) { return this; });
      const sv = vi.spyOn(L.Map.prototype, 'setView').mockImplementation(function (this: L.Map) { return this; });
      view = createMapView(div, { cartoKey: 'k' });
      expect(fit.mock.calls[0]![1]).toEqual({ paddingTopLeft: [16, 16], paddingBottomRight: [16, 16], animate: true });
      view.focus({ lat: 28.3, lon: -16.5 });
      expect(sv.mock.calls[0]![0]).toEqual([28.3, -16.5]);
      expect(sv.mock.calls[0]![1]).toBe(15);
      expect(sv.mock.calls[0]![2]).toEqual({ animate: true });
      view.fitArea(SPAIN_BOUNDS);
      expect(fit.mock.calls[1]![1]).toEqual({ paddingTopLeft: [16, 16], paddingBottomRight: [16, 16], animate: true });
    });

    it('animate false is passed to fitBounds and setView', () => {
      const fit = vi.spyOn(L.Map.prototype, 'fitBounds').mockImplementation(function (this: L.Map) { return this; });
      const sv = vi.spyOn(L.Map.prototype, 'setView').mockImplementation(function (this: L.Map) { return this; });
      const v = make();
      v.focus({ lat: 28.3, lon: -16.5 }, 12);
      expect(fit.mock.calls[0]![1]).toEqual({ paddingTopLeft: [16, 16], paddingBottomRight: [16, 16], animate: false });
      expect(sv.mock.calls[0]![1]).toBe(12);
      expect(sv.mock.calls[0]![2]).toEqual({ animate: false });
    });

    it('markers have price-pin-wrap class, keyboard and riseOnHover enabled', () => {
      const spy = vi.spyOn(L, 'marker');
      const v = make();
      v.setStations([vm('1')]);
      const opts = spy.mock.calls[0]![1] as L.MarkerOptions;
      expect(opts.keyboard).toBe(true);
      expect(opts.riseOnHover).toBe(true);
      expect(opts.title).toBe('1,51');
      expect(div.querySelectorAll('.leaflet-marker-pane .price-pin-wrap').length).toBe(1);
    });

    it('invalidateSize calls through to the leaflet map', () => {
      const spy = vi.spyOn(L.Map.prototype, 'invalidateSize');
      const v = make();
      v.invalidateSize();
      expect(spy).toHaveBeenCalledTimes(1);
    });

    it('user dot and ring are styled, updated in place, and the ring is removed at accuracy >= 2000 or null', () => {
      const dotSpy = vi.spyOn(L, 'circleMarker');
      const ringSpy = vi.spyOn(L, 'circle');
      const v = make();
      const p1 = { lat: 28.4, lon: -16.3 };
      const p2 = { lat: 28.3, lon: -16.4 };
      v.setUserPosition(p1, 50);
      const dot = dotSpy.mock.results[0]!.value as L.CircleMarker;
      const ring = ringSpy.mock.results[0]!.value as L.Circle;
      const dotOpts = dot.options;
      expect(dotOpts.color).toBe('#ffffff');
      expect(dotOpts.fillColor).toBe('#1a73e8');
      expect(dotOpts.className).toBe('user-dot');
      expect(ring.options.color).toBe('#1a73e8');
      expect(ring.options.fillColor).toBe('#1a73e8');
      expect(ring.options.interactive).toBe(false);
      expect(ring.options.fillOpacity).toBe(0.12);
      const front = vi.spyOn(dot, 'bringToFront');

      v.setUserPosition(p2, 60);
      expect(ringSpy).toHaveBeenCalledTimes(1);
      expect(dotSpy).toHaveBeenCalledTimes(1);
      expect(ring.getLatLng().lat).toBeCloseTo(28.3, 6);
      expect(ring.getLatLng().lng).toBeCloseTo(-16.4, 6);
      expect(ring.getRadius()).toBe(60);
      expect(dot.getLatLng().lat).toBeCloseTo(28.3, 6);
      expect(front).not.toHaveBeenCalled();

      v.setUserPosition(p2, 2000);
      expect(div.querySelectorAll('.user-dot').length).toBe(1);
      expect(div.querySelectorAll('.leaflet-overlay-pane path').length).toBe(1);

      v.setUserPosition(p2, 1999);
      expect(ringSpy).toHaveBeenCalledTimes(2);
      expect(div.querySelectorAll('.leaflet-overlay-pane path').length).toBe(2);

      v.setUserPosition(p2, null);
      expect(div.querySelectorAll('.user-dot').length).toBe(1);
      expect(div.querySelectorAll('.leaflet-overlay-pane path').length).toBe(1);
    });

    it('new ring brings the dot to front', () => {
      const dotSpy = vi.spyOn(L, 'circleMarker');
      const v = make();
      v.setUserPosition({ lat: 28.4, lon: -16.3 }, null);
      const dot = dotSpy.mock.results[0]!.value as L.CircleMarker;
      const front = vi.spyOn(dot, 'bringToFront');
      v.setUserPosition({ lat: 28.4, lon: -16.3 }, 100);
      expect(front).toHaveBeenCalledTimes(1);
    });
  });

  describe('tile style switcher', () => {
    const KEY = 'tgp:map-style:v1';

    function memStorage(initial: Record<string, string> = {}) {
      const data = new Map<string, string>(Object.entries(initial));
      return {
        getItem: vi.fn((k: string) => (data.has(k) ? data.get(k)! : null)),
        setItem: vi.fn((k: string, v: string) => { data.set(k, v); }),
        removeItem: vi.fn((k: string) => { data.delete(k); }),
        data,
      };
    }

    function radios(): HTMLInputElement[] {
      return Array.from(div.querySelectorAll<HTMLInputElement>('.leaflet-control-layers input[type="radio"]'));
    }
    function click(i: number): void {
      radios()[i]!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    }
    function attribution(): string {
      return div.querySelector('.leaflet-control-attribution')?.textContent ?? '';
    }

    it('creates three tile layers by default and adds only the Voyager one to the map', () => {
      const spy = vi.spyOn(L, 'tileLayer');
      make();
      expect(spy).toHaveBeenCalledTimes(3);
      const urls = spy.mock.calls.map((c) => c[0]);
      expect(urls).toEqual([
        'https://basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}.png?key=k',
        'https://basemaps.cartocdn.com/rastertiles/light_all/{z}/{x}/{y}.png?key=k',
        'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
      ]);
      const layers = spy.mock.results.map((r) => r.value as L.TileLayer);
      // hasLayer needs the map; use the container's tile pane instead
      expect(div.querySelectorAll('.leaflet-tile-pane .leaflet-layer').length).toBe(1);
      expect(layers.length).toBe(3);
    });

    it('renders a layers control with three radios, Voyager checked, and a labelled toggle', () => {
      make();
      expect(div.querySelector('.leaflet-control-layers')).not.toBeNull();
      const r = radios();
      expect(r.length).toBe(3);
      expect(r.map((x) => x.checked)).toEqual([true, false, false]);
      const toggle = div.querySelector('.leaflet-control-layers-toggle')!;
      expect(toggle.getAttribute('aria-label')).toBe('Estilo del mapa');
      expect(toggle.getAttribute('title')).toBe('Estilo del mapa');
    });

    it('selecting Positron keeps CARTO attribution; selecting OSM shows OpenStreetMap without CARTO', () => {
      make();
      click(1);
      expect(radios().map((x) => x.checked)).toEqual([false, true, false]);
      expect(attribution()).toContain('CARTO');
      click(2);
      expect(radios().map((x) => x.checked)).toEqual([false, false, true]);
      expect(attribution()).toContain('OpenStreetMap');
      expect(attribution()).not.toContain('CARTO');
    });

    it('persists the chosen style and restores it in a new view', () => {
      const storage = memStorage();
      view = createMapView(div, { animate: false, storage, cartoKey: 'k' });
      click(2);
      expect(storage.setItem).toHaveBeenCalledWith(KEY, 'osm');
      expect(storage.data.get(KEY)).toBe('osm');
      view.destroy();
      view = null;
      div.remove();
      div = document.createElement('div');
      document.body.appendChild(div);
      view = createMapView(div, { animate: false, storage, cartoKey: 'k' });
      expect(radios().map((x) => x.checked)).toEqual([false, false, true]);
      expect(attribution()).not.toContain('CARTO');
    });

    it('falls back to Voyager when storage holds an invalid id', () => {
      view = createMapView(div, { animate: false, cartoKey: 'k', storage: memStorage({ [KEY]: 'bogus' }) });
      expect(radios().map((x) => x.checked)).toEqual([true, false, false]);
    });

    it.each([['null', null], ['omitted', undefined]])('switching with %s storage does not throw', (_n, storage) => {
      view = createMapView(div, { animate: false, storage, cartoKey: 'k' });
      expect(() => { click(1); click(2); }).not.toThrow();
      expect(radios().map((x) => x.checked)).toEqual([false, false, true]);
    });

    it('custom tileUrl: one tile layer, no control, no storage access, OSM attribution', () => {
      const storage = memStorage();
      const spy = vi.spyOn(L, 'tileLayer');
      view = createMapView(div, { animate: false, tileUrl: 'https://example.test/{z}/{x}/{y}.png', storage, cartoKey: 'k' });
      expect(spy).toHaveBeenCalledTimes(1);
      expect(spy.mock.calls[0]![0]).toBe('https://example.test/{z}/{x}/{y}.png');
      expect(div.querySelector('.leaflet-control-layers')).toBeNull();
      expect(storage.getItem).not.toHaveBeenCalled();
      expect(storage.setItem).not.toHaveBeenCalled();
      expect(attribution()).toContain('OpenStreetMap');
    });

    it('custom tileUrl layer attribution equals the exported OSM_ATTRIBUTION', () => {
      const spy = vi.spyOn(L, 'tileLayer');
      view = createMapView(div, { animate: false, tileUrl: 'https://example.test/{z}/{x}/{y}.png', cartoKey: 'k' });
      const opts = spy.mock.calls[0]![1] as L.TileLayerOptions;
      expect(opts.attribution).toBe(OSM_ATTRIBUTION);
    });

    it.each([['omitted', undefined], ['empty string', ''], ['null', null]])(
      'without a key (%s): one OSM layer, no control, OSM-only attribution, no CARTO requests',
      (_n, cartoKey) => {
        const spy = vi.spyOn(L, 'tileLayer');
        view = createMapView(div, { animate: false, ...(cartoKey === undefined ? {} : { cartoKey }) });
        expect(spy).toHaveBeenCalledTimes(1);
        expect(spy.mock.calls[0]![0]).toBe('https://tile.openstreetmap.org/{z}/{x}/{y}.png');
        expect(spy.mock.calls.some((c) => String(c[0]).includes('cartocdn'))).toBe(false);
        expect(div.querySelector('.leaflet-control-layers')).toBeNull();
        expect(attribution()).toContain('OpenStreetMap');
        expect(attribution()).not.toContain('CARTO');
      },
    );

    it('without a key and stored voyager: uses OSM and never writes storage', () => {
      const storage = memStorage({ [KEY]: 'voyager' });
      const spy = vi.spyOn(L, 'tileLayer');
      view = createMapView(div, { animate: false, storage });
      expect(spy.mock.calls.map((c) => c[0])).toEqual(['https://tile.openstreetmap.org/{z}/{x}/{y}.png']);
      expect(storage.setItem).not.toHaveBeenCalled();
      expect(attribution()).not.toContain('CARTO');
    });

    it('with a key and stored osm: OSM radio is checked', () => {
      view = createMapView(div, { animate: false, cartoKey: 'k', storage: memStorage({ [KEY]: 'osm' }) });
      expect(radios().map((x) => x.checked)).toEqual([false, false, true]);
    });

    it('with a key and stored positron: Positron radio is checked', () => {
      view = createMapView(div, { animate: false, cartoKey: 'k', storage: memStorage({ [KEY]: 'positron' }) });
      expect(radios().map((x) => x.checked)).toEqual([false, true, false]);
    });

    it('CARTO layers get maxNativeZoom 18 and maxZoom 19; the OSM layer has no maxNativeZoom key', () => {
      const spy = vi.spyOn(L, 'tileLayer');
      view = createMapView(div, { animate: false, cartoKey: 'k' });
      const opts = spy.mock.calls.map((c) => c[1] as L.TileLayerOptions);
      expect(opts.length).toBe(3);
      expect(opts[0]!.maxNativeZoom).toBe(18);
      expect(opts[0]!.maxZoom).toBe(19);
      expect(opts[1]!.maxNativeZoom).toBe(18);
      expect(opts[1]!.maxZoom).toBe(19);
      expect(opts[2]!.maxZoom).toBe(19);
      expect('maxNativeZoom' in opts[2]!).toBe(false);
    });

    it('custom tileUrl layer options have no maxNativeZoom key', () => {
      const spy = vi.spyOn(L, 'tileLayer');
      view = createMapView(div, { animate: false, tileUrl: 'https://example.test/{z}/{x}/{y}.png', cartoKey: 'k' });
      const opts = spy.mock.calls[0]![1] as L.TileLayerOptions;
      expect('maxNativeZoom' in opts).toBe(false);
    });

    it('places the collapsed layers control in the bottom-right corner', () => {
      make();
      const control = div.querySelector('.leaflet-bottom.leaflet-right .leaflet-control-layers');
      expect(control).not.toBeNull();
      expect(control!.classList.contains('leaflet-control-layers-expanded')).toBe(false);
    });
  });
});

describe('pins: grouping flag', () => {
  const NEAR = ['1', '2', '3', '4', '5'];
  const FAR = vm('50'); // about 0.4 degrees north of the others
  const groups = () => Array.from(div.querySelectorAll('.pin-group'));
  const countOf = (g: Element) => g.querySelector('.pin-group__count')?.textContent;
  const priceOf = (g: Element) => g.querySelector('.pin-group__price')?.textContent;
  const icons = () => div.querySelectorAll('.leaflet-marker-pane .leaflet-marker-icon');
  const pins = () => div.querySelectorAll('.leaflet-marker-pane .price-pin');
  const near = (over: Record<string, Partial<MarkerViewModel>> = {}) => NEAR.map((id) => vm(id, over[id] ?? {}));

  let hadMatchMedia: boolean;
  let originalMatchMedia: unknown;
  let hadGetAnimations: boolean;
  let stubbed = false;

  function stubBrowser(): void {
    const win = window as unknown as { matchMedia?: unknown };
    hadMatchMedia = 'matchMedia' in win;
    originalMatchMedia = win.matchMedia;
    win.matchMedia = (q: string) => ({
      matches: false, media: q, onchange: null, addEventListener: () => {}, removeEventListener: () => {},
      addListener: () => {}, removeListener: () => {}, dispatchEvent: () => false,
    });
    const eproto = Element.prototype as unknown as { getAnimations?: unknown };
    hadGetAnimations = 'getAnimations' in eproto;
    if (!hadGetAnimations) eproto.getAnimations = () => [];
    stubbed = true;
  }

  afterEach(() => {
    if (!stubbed) return;
    stubbed = false;
    if (!hadGetAnimations) delete (Element.prototype as unknown as { getAnimations?: unknown }).getAnimations;
    const win = window as unknown as { matchMedia?: unknown };
    if (hadMatchMedia) win.matchMedia = originalMatchMedia;
    else delete win.matchMedia;
  });

  function open(): MapView {
    const v = make();
    v.focus({ lat: 28.35, lon: -16.7 }, 9);
    return v;
  }

  describe('not grouped (default)', () => {
    it('puts every pin on the map, also overlapping ones, and creates no group, without matchMedia', () => {
      onTestFinished(replaceMatchMedia(undefined));
      expect(typeof window.matchMedia).toBe('undefined');
      const v = open();
      v.setStations(near());
      expect(pins().length).toBe(5);
      expect(groups().length).toBe(0);
      v.setStations(near(), false);
      expect(pins().length).toBe(5);
      expect(groups().length).toBe(0);
    });

    it('an explicit false and the default behave the same when switching lists', () => {
      const v = open();
      v.setStations([...near(), FAR]);
      v.setStations([vm('1'), vm('2')], false);
      expect(pins().length).toBe(2);
    });
  });

  describe('grouped', () => {
    beforeEach(stubBrowser);

    it('forms a group with the right number and leaves a far pin alone', () => {
      const v = open();
      v.setStations([...near(), FAR], true);
      expect(groups().map(countOf)).toEqual(['5']);
      expect(pins().length).toBe(1);
      expect(pins()[0]!.textContent).toBe('1,550');
    });

    it('passes cheapest in the marker options so the group can show its badge', () => {
      const spy = vi.spyOn(L, 'marker');
      const v = open();
      v.setStations([vm('1', { cheapest: true }), vm('2')], true);
      const flags = spy.mock.calls.map((c) => (c[1] as { cheapest?: boolean }).cheapest);
      expect(flags).toEqual([true, false]);
      expect(groups().length).toBe(1);
      expect(groups()[0]!.classList.contains('pin-group--cheapest')).toBe(true);
    });

    it('keeps the selected pin outside the group, visible and on top, at every zoom', () => {
      const v = open();
      v.setStations(near({ '3': { selected: true } }), true);
      expect(groups().map(countOf)).toEqual(['4']);
      const sel = () => div.querySelectorAll('.price-pin--selected');
      expect(sel().length).toBe(1);
      expect(sel()[0]!.closest('.pin-group')).toBeNull();
      const z = (el: Element) => Number.parseFloat((el.closest('.leaflet-marker-icon') as HTMLElement).style.zIndex);
      expect(z(sel()[0]!)).toBeGreaterThan(z(groups()[0]!));
      for (const zoom of [3, 6, 9, 14, 18]) {
        v.focus({ lat: 28.13, lon: -16.7 }, zoom);
        expect(sel().length).toBe(1);
        expect(sel()[0]!.textContent).toBe('1,53');
        expect(sel()[0]!.closest('.pin-group')).toBeNull();
        expect(sel()[0]!.closest('.leaflet-marker-icon')).not.toBeNull();
        // At high zoom leaflet.markercluster removes pins far off screen
        // (removeOutsideVisibleBounds), so only the selected pin is left in the DOM.
        // The total is therefore only meaningful at the lower zooms.
        const total = groups().reduce((n, g) => n + Number(countOf(g)), 0) + pins().length;
        if (zoom <= 14) expect(total).toBe(5);
      }
    });

    it('selecting another pin swaps them, and clearing the selection restores the number', () => {
      const v = open();
      v.setStations(near({ '3': { selected: true } }), true);
      v.setStations(near({ '2': { selected: true } }), true);
      expect(groups().map(countOf)).toEqual(['4']);
      expect(Array.from(div.querySelectorAll('.price-pin--selected')).map((e) => e.textContent)).toEqual(['1,52']);
      expect(pins().length).toBe(1);
      v.setStations(near(), true);
      expect(groups().map(countOf)).toEqual(['5']);
      expect(pins().length).toBe(0);
      expect(div.querySelectorAll('.price-pin--selected').length).toBe(0);
    });

    it('filtering updates the number and the badge, an empty list removes everything, the view stays', () => {
      const v = open();
      v.setStations(near({ '2': { cheapest: true } }), true);
      expect(groups()[0]!.classList.contains('pin-group--cheapest')).toBe(true);
      const center = v.getCenter();
      const zoom = v.getZoom();
      v.setStations([vm('1'), vm('3'), vm('4')], true);
      expect(groups().map(countOf)).toEqual(['3']);
      expect(groups()[0]!.classList.contains('pin-group--cheapest')).toBe(false);
      v.setStations([], true);
      expect(icons().length).toBe(0);
      expect(groups().length).toBe(0);
      expect(v.getCenter()).toEqual(center);
      expect(v.getZoom()).toBe(zoom);
    });

    it('switching grouped to not grouped and back leaves no pins or groups behind', () => {
      const v = open();
      const list = [...near(), FAR];
      v.setStations(list, true);
      v.setStations(list, false);
      expect(groups().length).toBe(0);
      expect(pins().length).toBe(6);
      expect(icons().length).toBe(6);
      v.setStations(list, true);
      expect(groups().map(countOf)).toEqual(['5']);
      expect(icons().length).toBe(2);
      v.setStations(list, false);
      expect(icons().length).toBe(6);
      v.setStations([], false);
      expect(icons().length).toBe(0);
    });

    describe('group colour, price and badge', () => {
      const tierOf = (el: Element) => ['t1', 't2', 't3', 't4', 't5'].filter((t) => el.classList.contains(`pin-group--${t}`));
      const mixed = (over: Record<string, Partial<MarkerViewModel>> = {}) =>
        near({
          '1': { tier: 't1', price: 1.431, cheapest: true },
          '2': { tier: 't2', price: 1.52 },
          '3': { tier: 't3', price: 1.53 },
          '4': { tier: 't4', price: 1.54 },
          '5': { tier: 't5', price: 1.55 },
          ...over,
        });

      it('passes tier, price and cheapest in the marker options', () => {
        const spy = vi.spyOn(L, 'marker');
        const v = open();
        v.setStations([vm('1', { tier: 't2', price: 1.499, cheapest: true }), vm('2', { tier: 't4', price: 1.61 })], true);
        const opts = spy.mock.calls.map((c) => c[1] as { tier?: string; price?: number; cheapest?: boolean });
        expect(opts.map((o) => [o.tier, o.price, o.cheapest])).toEqual([['t2', 1.499, true], ['t4', 1.61, false]]);
      });

      it('colours the group with the tier of its cheapest pin and says the lowest price', () => {
        const v = open();
        v.setStations(mixed(), true);
        expect(groups()).toHaveLength(1);
        expect(tierOf(groups()[0]!)).toEqual(['t1']);
        expect(groups()[0]!.getAttribute('aria-label')).toBe('5 gasolineras agrupadas, desde 1,431 €/L, incluye la más barata');
      });

      it('colours by price and not by the cheapest flag: no badge, tier of the lowest price', () => {
        const v = open();
        v.setStations(mixed({ '1': { tier: 't2', price: 1.45, cheapest: false }, '2': { tier: 't4', price: 1.5 } }), true);
        expect(tierOf(groups()[0]!)).toEqual(['t2']);
        expect(groups()[0]!.classList.contains('pin-group--cheapest')).toBe(false);
        expect(groups()[0]!.getAttribute('aria-label')).toBe('5 gasolineras agrupadas, desde 1,450 €/L');
      });

      it.each(['t1', 't2', 't3', 't4', 't5'] as const)('a group whose cheapest is %s gets that class only', (tier) => {
        const v = open();
        v.setStations(near({ '1': { tier, price: 1.4 } }), true);
        expect(tierOf(groups()[0]!)).toEqual([tier]);
      });

      it('selecting the cheapest pin gives the group the next price colour and label and removes the badge; clearing restores', () => {
        const v = open();
        v.setStations(mixed(), true);
        v.setStations(mixed({ '1': { tier: 't1', price: 1.431, cheapest: true, selected: true } }), true);
        expect(groups().map(countOf)).toEqual(['4']);
        expect(tierOf(groups()[0]!)).toEqual(['t2']);
        expect(groups()[0]!.classList.contains('pin-group--cheapest')).toBe(false);
        expect(groups()[0]!.getAttribute('aria-label')).toBe('4 gasolineras agrupadas, desde 1,520 €/L');
        expect(div.querySelectorAll('.price-pin--selected.price-pin--t1').length).toBe(1);
        v.setStations(mixed(), true);
        expect(groups().map(countOf)).toEqual(['5']);
        expect(tierOf(groups()[0]!)).toEqual(['t1']);
        expect(groups()[0]!.classList.contains('pin-group--cheapest')).toBe(true);
        expect(groups()[0]!.getAttribute('aria-label')).toBe('5 gasolineras agrupadas, desde 1,431 €/L, incluye la más barata');
      });

      it('selecting a pin that is not the cheapest keeps colour, label and badge', () => {
        const v = open();
        v.setStations(mixed({ '4': { tier: 't4', price: 1.54, selected: true } }), true);
        expect(tierOf(groups()[0]!)).toEqual(['t1']);
        expect(groups()[0]!.getAttribute('aria-label')).toBe('4 gasolineras agrupadas, desde 1,431 €/L, incluye la más barata');
      });

      it('new prices or fewer pins update colour, label and badge', () => {
        const v = open();
        v.setStations(mixed(), true);
        v.setStations(mixed({ '1': { tier: 't5', price: 1.8, cheapest: false }, '2': { tier: 't2', price: 1.52, cheapest: true } }), true);
        expect(tierOf(groups()[0]!)).toEqual(['t2']);
        expect(groups()[0]!.getAttribute('aria-label')).toBe('5 gasolineras agrupadas, desde 1,520 €/L, incluye la más barata');
        v.setStations(mixed().slice(3), true);
        expect(groups().map(countOf)).toEqual(['2']);
        expect(tierOf(groups()[0]!)).toEqual(['t4']);
        expect(groups()[0]!.getAttribute('aria-label')).toBe('2 gasolineras agrupadas, desde 1,540 €/L');
        expect(groups()[0]!.classList.contains('pin-group--cheapest')).toBe(false);
      });
    });

    describe('lowest price inside the group', () => {
      const shown = (g: Element) => /desde ([\d,]+) €\/L/.exec(g.getAttribute('aria-label') ?? '')?.[1];

      it('shows the count and the lowest price, hidden from screen readers, equal to the label price', () => {
        const v = open();
        v.setStations([...near(), FAR], true);
        const g = groups()[0]!;
        expect(g.querySelectorAll('.pin-group__count')).toHaveLength(1);
        expect(g.querySelectorAll('.pin-group__price')).toHaveLength(1);
        expect(countOf(g)).toBe('5');
        expect(priceOf(g)).toBe('1,510');
        expect(g.querySelector('.pin-group__price')!.getAttribute('aria-hidden')).toBe('true');
        expect(g.querySelector('.pin-group__count')!.hasAttribute('aria-hidden')).toBe(false);
        expect(shown(g)).toBe(priceOf(g));
      });

      it('selecting the cheapest pin changes the price to the next one and one station fewer; clearing restores both', () => {
        const v = open();
        const mix = (sel: boolean) => near({ '1': { price: 1.431, cheapest: true, selected: sel }, '2': { price: 1.52 } });
        v.setStations(mix(false), true);
        expect(priceOf(groups()[0]!)).toBe('1,431');
        expect(countOf(groups()[0]!)).toBe('5');
        v.setStations(mix(true), true);
        expect(priceOf(groups()[0]!)).toBe('1,520');
        expect(countOf(groups()[0]!)).toBe('4');
        expect(shown(groups()[0]!)).toBe('1,520');
        v.setStations(mix(false), true);
        expect(priceOf(groups()[0]!)).toBe('1,431');
        expect(countOf(groups()[0]!)).toBe('5');
      });

      it('new prices or fewer pins update the visible price', () => {
        const v = open();
        v.setStations(near(), true);
        expect(priceOf(groups()[0]!)).toBe('1,510');
        v.setStations(near({ '3': { price: 1.299 } }), true);
        expect(priceOf(groups()[0]!)).toBe('1,299');
        v.setStations([vm('4'), vm('5')], true);
        expect(countOf(groups()[0]!)).toBe('2');
        expect(priceOf(groups()[0]!)).toBe('1,540');
        expect(shown(groups()[0]!)).toBe('1,540');
      });

      it('two separate groups at the lowest price both have the badge and show the same price', () => {
        const v = open();
        const north = (id: string) => vm(id, { lat: 29.0 + Number(id) * 0.001, price: 1.4, cheapest: true, tier: 't1' });
        v.setStations([vm('1', { cheapest: true, price: 1.4, tier: 't1' }), vm('2'), north('6'), north('7')], true);
        const gs = groups();
        expect(gs).toHaveLength(2);
        expect(gs.every((g) => g.classList.contains('pin-group--cheapest'))).toBe(true);
        expect(gs.map(priceOf)).toEqual(['1,400', '1,400']);
        expect(gs.map(shown)).toEqual(['1,400', '1,400']);
      });

      it('single pins and the not-grouped mode have no price element', () => {
        const v = open();
        v.setStations([...near(), FAR], true);
        expect(pins()).toHaveLength(1);
        expect(pins()[0]!.querySelector('.pin-group__price')).toBeNull();
        expect(pins()[0]!.querySelector('.pin-group__count')).toBeNull();
        v.setStations([...near(), FAR], false);
        expect(div.querySelectorAll('.pin-group__price')).toHaveLength(0);
        expect(div.querySelectorAll('.pin-group__count')).toHaveLength(0);
      });
    });

    it('destroy works with a group present', () => {
      const v = open();
      v.setStations(near(), true);
      expect(groups().length).toBe(1);
      expect(() => v.destroy()).not.toThrow();
      expect(div.querySelector('.leaflet-pane')).toBeNull();
      view = null;
    });
  });

  describe.each([['not grouped', false], ['grouped', true]])('click and keyboard, %s', (_n, grouped) => {
    beforeEach(stubBrowser);

    function setup(): { cb: ReturnType<typeof vi.fn>; el: Element } {
      const v = open();
      const cb = vi.fn();
      v.onMarkerClick(cb);
      v.setStations([vm('50'), vm('1'), vm('2')], grouped);
      const el = Array.from(pins()).find((p) => p.textContent === '1,550')!;
      return { cb, el: el.closest('.leaflet-marker-icon')! };
    }
    const key = (el: Element, k: string, code: number) => {
      for (const type of ['keydown', 'keypress']) {
        el.dispatchEvent(new KeyboardEvent(type, { key: k, keyCode: code, bubbles: true, cancelable: true }));
      }
    };

    it('a click calls the callback once with the id', () => {
      const { cb, el } = setup();
      el.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      expect(cb).toHaveBeenCalledTimes(1);
      expect(cb).toHaveBeenCalledWith('50');
    });

    it('Enter calls the callback once with the id', () => {
      const { cb, el } = setup();
      key(el, 'Enter', 13);
      expect(cb).toHaveBeenCalledTimes(1);
      expect(cb).toHaveBeenCalledWith('50');
    });

    it.each([['a', 65], [' ', 32], ['Tab', 9], ['Escape', 27]])('key %j does not call it', (k, code) => {
      const { cb, el } = setup();
      key(el, k, code);
      expect(cb).not.toHaveBeenCalled();
    });
  });
});
