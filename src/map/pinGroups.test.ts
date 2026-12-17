// Assumed API (src/map/pinGroups.ts):
//   GROUP_RADIUS_PX = 80
//   createPinGroups({ animate, bottomInset }): L.MarkerClusterGroup
//   spreadPositions(count, center: L.Point): L.Point[]
// Group icon: divIcon whose element has class `pin-group` (plus `pin-group--cheapest` when a marker
// with options.cheapest === true is inside) and the count as text. Accessible name is the icon's aria-label.
/// <reference types="leaflet.markercluster" />
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import L from 'leaflet';
import { createPinGroups, spreadPositions } from './pinGroups';

const CENTER: [number, number] = [40, -3];
const MAP_W = 400;
let MAP_H = 600;

let div: HTMLDivElement;
let map: L.Map;
let group: L.MarkerClusterGroup;
let inset = 0;
let hadMatchMedia: boolean;
let originalMatchMedia: unknown;
let hadGetAnimations: boolean;

beforeEach(() => {
  const win = window as unknown as { matchMedia?: unknown };
  hadMatchMedia = 'matchMedia' in win;
  originalMatchMedia = win.matchMedia;
  win.matchMedia = (q: string) => ({
    matches: false,
    media: q,
    onchange: null,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => false,
  });
  const proto = (window as unknown as { SVGSVGElement: { prototype: Record<string, unknown> } }).SVGSVGElement.prototype;
  if (!proto.createSVGRect) proto.createSVGRect = () => ({});
  const eproto = Element.prototype as unknown as { getAnimations?: unknown };
  hadGetAnimations = 'getAnimations' in eproto;
  if (!hadGetAnimations) eproto.getAnimations = () => [];
  MAP_H = 600;
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(() => MAP_W);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(() => MAP_H);
  div = document.createElement('div');
  document.body.appendChild(div);
  inset = 0;
});

afterEach(() => {
  try { map?.remove(); } catch { /* ignore */ }
  vi.restoreAllMocks();
  div.remove();
  if (!hadGetAnimations) delete (Element.prototype as unknown as { getAnimations?: unknown }).getAnimations;
  const win = window as unknown as { matchMedia?: unknown };
  if (hadMatchMedia) win.matchMedia = originalMatchMedia;
  else delete win.matchMedia;
});

function setup(zoom = 10): void {
  map = L.map(div, { zoomAnimation: false, fadeAnimation: false, markerZoomAnimation: false, maxZoom: 19 });
  map.setView(CENTER, zoom, { animate: false });
  group = createPinGroups({ animate: false, bottomInset: () => inset });
  map.addLayer(group);
}

/** A marker `dx` pixels east of the centre at the map's current zoom. */
function pinAt(dx: number, cheapest = false, zoom = map.getZoom()): L.Marker {
  const p = map.project(CENTER, zoom).add([dx, 0]);
  const ll = map.unproject(p, zoom);
  return pin(ll.lat, ll.lng, cheapest);
}

function pin(lat: number, lon: number, cheapest = false): L.Marker {
  return L.marker([lat, lon], {
    icon: L.divIcon({ className: 'test-pin', html: 'x', iconSize: [54, 30] }),
    cheapest,
  } as L.MarkerOptions);
}

const groups = (): HTMLElement[] => Array.from(div.querySelectorAll<HTMLElement>('.pin-group'));
const singles = (): HTMLElement[] => Array.from(div.querySelectorAll<HTMLElement>('.test-pin'));

describe('grouping by distance', () => {
  it('groups two markers 60 px apart', () => {
    setup();
    group.addLayers([pinAt(0), pinAt(60)]);
    expect(groups()).toHaveLength(1);
    expect(groups()[0]!.textContent).toContain('2');
    expect(singles()).toHaveLength(0);
  });

  it('keeps two markers 100 px apart separate', () => {
    setup();
    group.addLayers([pinAt(0), pinAt(100)]);
    expect(groups()).toHaveLength(0);
    expect(singles()).toHaveLength(2);
  });

  it('separates two grouped markers when zooming in', () => {
    setup();
    group.addLayers([pinAt(0), pinAt(60)]);
    expect(groups()).toHaveLength(1);
    map.setZoom(11, { animate: false });
    expect(groups()).toHaveLength(0);
    expect(singles()).toHaveLength(2);
  });
});

describe('pins that never separate', () => {
  function identical(): L.Marker[] {
    return [pin(CENTER[0], CENTER[1]), pin(CENTER[0], CENTER[1])];
  }

  it('stays grouped at zoom 19', () => {
    setup(19);
    group.addLayers(identical());
    expect(groups()).toHaveLength(1);
    expect(groups()[0]!.textContent).toContain('2');
  });

  it('spreads on click and closes on a second click', () => {
    setup(19);
    group.addLayers(identical());
    const icon = groups()[0]!;
    expect(icon.getAttribute('aria-expanded')).toBe('false');
    icon.click();
    expect(groups()[0]!.getAttribute('aria-expanded')).toBe('true');
    expect(singles()).toHaveLength(2);
    groups()[0]!.click();
    expect(groups()[0]!.getAttribute('aria-expanded')).toBe('false');
    expect(singles()).toHaveLength(0);
  });

  it('does not zoom when a group that cannot separate is clicked or opened with Enter', () => {
    setup(19);
    group.addLayers(identical());
    const cluster = group.getVisibleParent(group.getLayers()[0]! as L.Marker) as L.MarkerCluster;
    const spy = vi.fn();
    cluster.zoomToBounds = spy as unknown as L.MarkerCluster['zoomToBounds'];
    groups()[0]!.click();
    expect(groups()[0]!.getAttribute('aria-expanded')).toBe('true');
    groups()[0]!.dispatchEvent(new KeyboardEvent('keypress', { key: 'Enter', bubbles: true, cancelable: true }));
    expect(spy).not.toHaveBeenCalled();
  });

  it('closes on Escape', () => {
    setup(19);
    group.addLayers(identical());
    groups()[0]!.click();
    expect(groups()[0]!.getAttribute('aria-expanded')).toBe('true');
    div.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    expect(groups()[0]!.getAttribute('aria-expanded')).toBe('false');
    expect(singles()).toHaveLength(0);
  });
});

describe('tap and keyboard on a group that can separate', () => {
  type Pad = { tl: [number, number]; br: [number, number] };

  function normalise(o: L.FitBoundsOptions | undefined): Pad {
    const opts = (o ?? {}) as { padding?: [number, number]; paddingTopLeft?: [number, number]; paddingBottomRight?: [number, number] };
    if (opts.padding) return { tl: opts.padding, br: opts.padding };
    return { tl: opts.paddingTopLeft ?? [0, 0], br: opts.paddingBottomRight ?? [0, 0] };
  }

  function prepare(): { spy: ReturnType<typeof vi.fn>; icon: HTMLElement } {
    setup();
    const a = pinAt(0);
    const b = pinAt(60);
    group.addLayers([a, b]);
    const cluster = group.getVisibleParent(a) as L.MarkerCluster;
    const spy = vi.fn();
    cluster.zoomToBounds = spy as unknown as L.MarkerCluster['zoomToBounds'];
    return { spy, icon: groups()[0]! };
  }

  const enter = (icon: HTMLElement, key = 'Enter'): void => {
    icon.dispatchEvent(new KeyboardEvent('keypress', { key, bubbles: true, cancelable: true }));
  };

  it('click calls zoomToBounds with 40/130/40 padding and no inset', () => {
    const { spy, icon } = prepare();
    icon.click();
    expect(spy).toHaveBeenCalledTimes(1);
    expect(normalise(spy.mock.calls[0]![0])).toEqual({ tl: [40, 130], br: [40, 40] });
  });

  it('Enter calls zoomToBounds with the same padding', () => {
    const { spy, icon } = prepare();
    enter(icon);
    expect(spy).toHaveBeenCalledTimes(1);
    expect(normalise(spy.mock.calls[0]![0])).toEqual({ tl: [40, 130], br: [40, 40] });
  });

  it('another key does nothing', () => {
    const { spy, icon } = prepare();
    enter(icon, 'a');
    enter(icon, ' ');
    expect(spy).not.toHaveBeenCalled();
  });

  it('adds the bottom inset, read at the time of the click', () => {
    const { spy, icon } = prepare();
    inset = 100;
    icon.click();
    expect(normalise(spy.mock.calls[0]![0])).toEqual({ tl: [40, 130], br: [40, 140] });
    inset = 20;
    icon.click();
    expect(normalise(spy.mock.calls[1]![0])).toEqual({ tl: [40, 130], br: [40, 60] });
  });

  it('uses 16 px on every side with a large inset', () => {
    const { spy, icon } = prepare();
    inset = 500;
    icon.click();
    expect(normalise(spy.mock.calls[0]![0])).toEqual({ tl: [16, 16], br: [16, 16] });
  });

  it('keeps 40/130 padding when top and bottom padding equal half the map height', () => {
    const { spy, icon } = prepare();
    MAP_H = 340; // 130 + 40 == 170
    icon.click();
    expect(normalise(spy.mock.calls[0]![0])).toEqual({ tl: [40, 130], br: [40, 40] });
    MAP_H = 339;
    icon.click();
    expect(normalise(spy.mock.calls[1]![0])).toEqual({ tl: [16, 16], br: [16, 16] });
  });

  it('keeps the inset padding when it makes the sum equal half the map height', () => {
    const { spy, icon } = prepare();
    inset = 130; // 130 + 40 + 130 == 300 == 600 / 2
    icon.click();
    expect(normalise(spy.mock.calls[0]![0])).toEqual({ tl: [40, 130], br: [40, 170] });
    inset = 131;
    icon.click();
    expect(normalise(spy.mock.calls[1]![0])).toEqual({ tl: [16, 16], br: [16, 16] });
  });

  it('uses 16 px on every side on a low map', () => {
    const { spy, icon } = prepare();
    MAP_H = 200;
    icon.click();
    expect(normalise(spy.mock.calls[0]![0])).toEqual({ tl: [16, 16], br: [16, 16] });
  });
});

describe('group options', () => {
  it('does not show the coverage polygon on hover', () => {
    setup();
    expect((group.options as L.MarkerClusterGroupOptions).showCoverageOnHover).toBe(false);
  });
});

describe('group label and badge', () => {
  it('labels a group without the cheapest', () => {
    setup();
    group.addLayers([pinAt(0), pinAt(20), pinAt(40)]);
    const icon = groups()[0]!;
    expect(icon.getAttribute('aria-label')).toBe('3 gasolineras agrupadas');
    expect(icon.classList.contains('pin-group--cheapest')).toBe(false);
  });

  it('labels a group that includes the cheapest and shows the badge class', () => {
    setup();
    group.addLayers([pinAt(0), pinAt(20, true), pinAt(40)]);
    const icon = groups()[0]!;
    expect(icon.getAttribute('aria-label')).toBe('3 gasolineras agrupadas, incluye la más barata');
    expect(icon.classList.contains('pin-group--cheapest')).toBe(true);
  });
});

describe('spreadPositions', () => {
  const centre = L.point(200, 300);

  it.each([1, 2, 3, 4, 7])('returns %i points above the centre, clear of each other', (n) => {
    const pts = spreadPositions(n, centre);
    expect(pts).toHaveLength(n);
    for (const p of pts) expect(p.y).toBeLessThan(centre.y);
    for (let i = 0; i < pts.length; i++) {
      for (let j = i + 1; j < pts.length; j++) {
        const dx = Math.abs(pts[i]!.x - pts[j]!.x);
        const dy = Math.abs(pts[i]!.y - pts[j]!.y);
        expect(dx >= 92 || dy >= 44).toBe(true);
      }
    }
  });

  const xy = (pts: L.Point[]): [number, number][] => pts.map((p) => [p.x, p.y]);

  it('places one point straight above the centre', () => {
    expect(xy(spreadPositions(1, centre))).toEqual([[200, 248]]);
  });

  it('places two points side by side, centred', () => {
    expect(xy(spreadPositions(2, centre))).toEqual([[154, 248], [246, 248]]);
  });

  it('places three points in one row, 92 px apart', () => {
    expect(xy(spreadPositions(3, centre))).toEqual([[108, 248], [200, 248], [292, 248]]);
  });

  it('puts the fourth point alone and centred in a second row 44 px higher', () => {
    expect(xy(spreadPositions(4, centre))).toEqual([[108, 248], [200, 248], [292, 248], [200, 204]]);
  });

  it('places seven points in rows of 3, 3 and 1, each centred', () => {
    expect(xy(spreadPositions(7, centre))).toEqual([
      [108, 248], [200, 248], [292, 248],
      [108, 204], [200, 204], [292, 204],
      [200, 160],
    ]);
  });

  it('returns no points for zero', () => {
    expect(spreadPositions(0, centre)).toEqual([]);
  });
});
