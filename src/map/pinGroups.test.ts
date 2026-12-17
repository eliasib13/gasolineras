// Assumed API (src/map/pinGroups.ts):
//   GROUP_RADIUS_PX = 80
//   createPinGroups({ animate, bottomInset }): L.MarkerClusterGroup
//   spreadPositions(count, center: L.Point): L.Point[]
// Marker options read by the group: `tier` ('t1'..'t5'), `price` (number, EUR/L) and `cheapest` (boolean).
// Group icon: divIcon whose element has class `pin-group`, exactly one `pin-group--tN` (the tier of the child with the
// lowest `price`, found among all descendants of nested groups), plus `pin-group--cheapest` when a marker with
// options.cheapest === true is inside. Its content is `<span class="pin-group__count">N</span>` followed by
// `<span class="pin-group__price" aria-hidden="true">1,300</span>` (formatPriceShort of the lowest price).
// Accessible name is the icon's aria-label: S.pinGroup(n, formatPrice(lowest price), cheapest), e.g.
// "3 gasolineras agrupadas, desde 1,300 €/L" and ", incluye la más barata" appended with the cheapest inside.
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
function pinAt(dx: number, o: PinOpts = {}, zoom = map.getZoom()): L.Marker {
  const p = map.project(CENTER, zoom).add([dx, 0]);
  const ll = map.unproject(p, zoom);
  return pin(ll.lat, ll.lng, o);
}

type PinOpts = { cheapest?: boolean; tier?: string; price?: number };

function pin(lat: number, lon: number, o: PinOpts = {}): L.Marker {
  return L.marker([lat, lon], {
    icon: L.divIcon({ className: 'test-pin', html: 'x', iconSize: [54, 30] }),
    cheapest: o.cheapest ?? false,
    tier: o.tier ?? 't3',
    price: o.price ?? 1.5,
  } as L.MarkerOptions);
}

const TIER_CLASSES = ['t1', 't2', 't3', 't4', 't5'].map((t) => `pin-group--${t}`);
const tierClasses = (el: Element): string[] => TIER_CLASSES.filter((c) => el.classList.contains(c));

const groups = (): HTMLElement[] => Array.from(div.querySelectorAll<HTMLElement>('.pin-group'));
const countOf = (g: Element): string | undefined => g.querySelector('.pin-group__count')?.textContent ?? undefined;
const priceOf = (g: Element): string | undefined => g.querySelector('.pin-group__price')?.textContent ?? undefined;
const singles = (): HTMLElement[] => Array.from(div.querySelectorAll<HTMLElement>('.test-pin'));

describe('grouping by distance', () => {
  it('groups two markers 60 px apart', () => {
    setup();
    group.addLayers([pinAt(0), pinAt(60)]);
    expect(groups()).toHaveLength(1);
    expect(countOf(groups()[0]!)).toBe('2');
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
    expect(countOf(groups()[0]!)).toBe('2');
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
  it('labels a group with the lowest price and without the cheapest', () => {
    setup();
    group.addLayers([pinAt(0, { price: 1.5 }), pinAt(20, { price: 1.3 }), pinAt(40, { price: 1.4 })]);
    const icon = groups()[0]!;
    expect(icon.getAttribute('aria-label')).toBe('3 gasolineras agrupadas, desde 1,300 €/L');
    expect(icon.classList.contains('pin-group--cheapest')).toBe(false);
  });

  it('labels a group that includes the cheapest and shows the badge class', () => {
    setup();
    group.addLayers([pinAt(0, { price: 1.5 }), pinAt(20, { cheapest: true, price: 1.3 }), pinAt(40, { price: 1.4 })]);
    const icon = groups()[0]!;
    expect(icon.getAttribute('aria-label')).toBe('3 gasolineras agrupadas, desde 1,300 €/L, incluye la más barata');
    expect(icon.classList.contains('pin-group--cheapest')).toBe(true);
  });

  it('formats the lowest price with three decimals', () => {
    setup();
    group.addLayers([pinAt(0, { price: 1.5 }), pinAt(20, { price: 1.45 })]);
    expect(groups()[0]!.getAttribute('aria-label')).toBe('2 gasolineras agrupadas, desde 1,450 €/L');
  });

  it('shows the badge whatever the colour: a cheapest pin in a red group', () => {
    setup();
    group.addLayers([pinAt(0, { tier: 't5', price: 1.8, cheapest: true }), pinAt(20, { tier: 't5', price: 1.9 })]);
    const icon = groups()[0]!;
    expect(icon.classList.contains('pin-group--t5')).toBe(true);
    expect(icon.classList.contains('pin-group--cheapest')).toBe(true);
  });

  it('with two green groups and one cheapest, only one has the badge', () => {
    setup(10);
    group.addLayers([
      pinAt(0, { tier: 't1', price: 1.31, cheapest: true }), pinAt(20, { tier: 't1', price: 1.32 }),
      pinAt(120, { tier: 't1', price: 1.33 }), pinAt(140, { tier: 't1', price: 1.34 }),
    ]);
    expect(groups()).toHaveLength(2);
    expect(groups().every((g) => g.classList.contains('pin-group--t1'))).toBe(true);
    expect(groups().filter((g) => g.classList.contains('pin-group--cheapest'))).toHaveLength(1);
  });
});

describe('group colour', () => {
  it('takes the tier class of its cheapest pin and no other tier class, in any insertion order', () => {
    const mixed = (): L.Marker[] => [
      pinAt(0, { tier: 't3', price: 1.5 }), pinAt(20, { tier: 't1', price: 1.3 }), pinAt(40, { tier: 't5', price: 1.7 }),
    ];
    for (const order of [[0, 1, 2], [2, 1, 0], [1, 0, 2], [1, 2, 0]]) {
      setup();
      const m = mixed();
      group.addLayers(order.map((i) => m[i]!));
      expect(groups()).toHaveLength(1);
      expect(tierClasses(groups()[0]!)).toEqual(['pin-group--t1']);
      expect(groups()[0]!.getAttribute('aria-label')).toBe('3 gasolineras agrupadas, desde 1,300 €/L');
      map.remove();
      div.innerHTML = '';
    }
  });

  it.each([['t1', 1.3], ['t2', 1.4], ['t3', 1.5], ['t4', 1.6], ['t5', 1.7]])('colours a group %s when its cheapest is %s', (tier, price) => {
    setup();
    group.addLayers([pinAt(0, { tier: 't5', price: 1.9 }), pinAt(20, { tier, price })]);
    expect(tierClasses(groups()[0]!)).toEqual([`pin-group--${tier}`]);
  });

  it('colours by the lowest price, not by the lowest tier name or the first pin', () => {
    setup();
    group.addLayers([pinAt(0, { tier: 't2', price: 1.4 }), pinAt(20, { tier: 't4', price: 1.35 })]);
    expect(tierClasses(groups()[0]!)).toEqual(['pin-group--t4']);
  });

  it('a group made of smaller groups uses the cheapest pin of all of them', () => {
    setup(10);
    group.addLayers([
      pinAt(0, { tier: 't5', price: 1.8 }), pinAt(20, { tier: 't4', price: 1.6 }),
      pinAt(120, { tier: 't2', price: 1.4 }), pinAt(140, { tier: 't3', price: 1.5 }),
    ]);
    expect(groups()).toHaveLength(2);
    expect(groups().map((g) => tierClasses(g)[0]).sort()).toEqual(['pin-group--t2', 'pin-group--t4']);
    map.setZoom(9, { animate: false });
    expect(groups()).toHaveLength(1);
    expect(countOf(groups()[0]!)).toBe('4');
    expect(tierClasses(groups()[0]!)).toEqual(['pin-group--t2']);
    expect(groups()[0]!.getAttribute('aria-label')).toBe('4 gasolineras agrupadas, desde 1,400 €/L');
  });

  it('a pin with the cheapest flag in the group and a lower price elsewhere: colour follows the price', () => {
    setup();
    group.addLayers([pinAt(0, { tier: 't1', price: 1.3, cheapest: true }), pinAt(20, { tier: 't2', price: 1.4 })]);
    expect(tierClasses(groups()[0]!)).toEqual(['pin-group--t1']);
  });

  it('recolours when the layers are replaced', () => {
    setup();
    group.addLayers([pinAt(0, { tier: 't1', price: 1.3 }), pinAt(20, { tier: 't2', price: 1.4 })]);
    expect(tierClasses(groups()[0]!)).toEqual(['pin-group--t1']);
    group.clearLayers();
    group.addLayers([pinAt(0, { tier: 't4', price: 1.6 }), pinAt(20, { tier: 't5', price: 1.7 })]);
    expect(tierClasses(groups()[0]!)).toEqual(['pin-group--t4']);
    expect(groups()[0]!.getAttribute('aria-label')).toBe('2 gasolineras agrupadas, desde 1,600 €/L');
  });
});

describe('lowest price inside the group', () => {
  const labelPrice = (g: Element): string | undefined => /desde ([\d,]+) €\/L/.exec(g.getAttribute('aria-label') ?? '')?.[1];

  it('shows the count and then the lowest price, as two spans', () => {
    setup();
    group.addLayers([pinAt(0, { price: 1.5 }), pinAt(20, { price: 1.3 }), pinAt(40, { price: 1.7 })]);
    const g = groups()[0]!;
    expect(g.querySelectorAll('.pin-group__count')).toHaveLength(1);
    expect(g.querySelectorAll('.pin-group__price')).toHaveLength(1);
    expect(countOf(g)).toBe('3');
    expect(priceOf(g)).toBe('1,300');
    const count = g.querySelector('.pin-group__count')!;
    expect(count.nextElementSibling).toBe(g.querySelector('.pin-group__price'));
    expect(g.textContent).toBe('31,300');
  });

  it('hides the price from screen readers and not the number', () => {
    setup();
    group.addLayers([pinAt(0, { price: 1.5 }), pinAt(20, { price: 1.3 })]);
    const g = groups()[0]!;
    expect(g.querySelector('.pin-group__price')!.getAttribute('aria-hidden')).toBe('true');
    expect(g.querySelector('.pin-group__count')!.hasAttribute('aria-hidden')).toBe(false);
  });

  it.each(['t1', 't2', 't3', 't4', 't5'])('equals the price in the label, tier %s, with and without the badge', (tier) => {
    for (const cheapest of [false, true]) {
      setup();
      group.addLayers([pinAt(0, { tier: 't5', price: 1.9 }), pinAt(20, { tier, price: 1.376, cheapest })]);
      const g = groups()[0]!;
      expect(priceOf(g)).toBe('1,376');
      expect(labelPrice(g)).toBe(priceOf(g));
      const label = g.getAttribute('aria-label')!;
      expect(label.split('1,376')).toHaveLength(2);
      expect(label).toBe(`2 gasolineras agrupadas, desde 1,376 €/L${cheapest ? ', incluye la más barata' : ''}`);
      map.remove();
      div.innerHTML = '';
    }
  });

  it('shows 1,400 for a lowest price of 1.4', () => {
    setup();
    group.addLayers([pinAt(0, { price: 1.4 }), pinAt(20, { price: 1.6 })]);
    expect(priceOf(groups()[0]!)).toBe('1,400');
  });

  it('a group made of smaller groups shows the lowest price of all of them', () => {
    setup(10);
    group.addLayers([
      pinAt(0, { price: 1.8 }), pinAt(20, { price: 1.6 }),
      pinAt(120, { price: 1.4 }), pinAt(140, { price: 1.5 }),
    ]);
    expect(groups().map(priceOf).sort()).toEqual(['1,400', '1,600']);
    map.setZoom(9, { animate: false });
    expect(groups()).toHaveLength(1);
    expect(countOf(groups()[0]!)).toBe('4');
    expect(priceOf(groups()[0]!)).toBe('1,400');
    expect(labelPrice(groups()[0]!)).toBe('1,400');
  });

  it('shows 120 and its price for 120 pins', () => {
    setup(10);
    group.addLayers(Array.from({ length: 120 }, (_, i) => pinAt(i % 30, { price: 1.5 + i / 1000 })));
    expect(groups()).toHaveLength(1);
    expect(countOf(groups()[0]!)).toBe('120');
    expect(priceOf(groups()[0]!)).toBe('1,500');
  });

  it('updates number and price when the pins are replaced', () => {
    setup();
    group.addLayers([pinAt(0, { price: 1.3 }), pinAt(20, { price: 1.4 })]);
    expect(priceOf(groups()[0]!)).toBe('1,300');
    group.clearLayers();
    group.addLayers([pinAt(0, { price: 1.6 }), pinAt(20, { price: 1.7 }), pinAt(40, { price: 1.8 })]);
    expect(countOf(groups()[0]!)).toBe('3');
    expect(priceOf(groups()[0]!)).toBe('1,600');
  });

  it('several groups carry the badge when stations tie at the lowest price', () => {
    setup(10);
    group.addLayers([
      pinAt(0, { tier: 't1', price: 1.31, cheapest: true }), pinAt(20, { tier: 't1', price: 1.32 }),
      pinAt(120, { tier: 't1', price: 1.31, cheapest: true }), pinAt(140, { tier: 't1', price: 1.34 }),
    ]);
    expect(groups()).toHaveLength(2);
    expect(groups().every((g) => g.classList.contains('pin-group--cheapest'))).toBe(true);
    expect(groups().map(priceOf)).toEqual(['1,310', '1,310']);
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
