/// <reference types="leaflet.markercluster" />
import L from 'leaflet';
import { MarkerClusterGroup } from 'leaflet.markercluster';
import type { PriceTier } from '../types';
import { formatPriceShort } from '../domain/format';
import { S } from '../ui/strings';

declare module 'leaflet' {
  interface MarkerOptions {
    /** The station has the lowest price: its group shows the coin badge. */
    cheapest?: boolean;
    /** Price tier of the station, for the colour of its group. */
    tier?: PriceTier;
    /** Price in EUR/L, to find the cheapest station of a group. */
    price?: number;
  }
}

// Options of leaflet.markercluster 2.0 that its 1.5 types lack.
interface PinGroupOptions extends L.MarkerClusterGroupOptions {
  clusterLabel: (cluster: L.MarkerCluster) => string;
  spiderfiedClusterOpacity: number;
}

// The package's own types are for Leaflet 2, so the class is cast once to the 1.9 types.
const PinGroup = MarkerClusterGroup as unknown as new (options: PinGroupOptions) => L.MarkerClusterGroup;

/** Pins closer than this are grouped. A pin is about 54x30 px, so separated pins never overlap. */
export const GROUP_RADIUS_PX = 80;

const GROUP_SIZE_PX = 44;
const PAD_SIDE = 40;
const PAD_TOP = 130;
const PAD_SMALL = 16;

const SPREAD_PER_ROW = 3;
const SPREAD_DX = 92;
const SPREAD_DY = 44;
const SPREAD_FIRST_ROW = 52; // leaves the group's circle clear below the first row

/** Places for the pins of an opened group: centred rows of up to three, stacked above it. */
export function spreadPositions(count: number, center: L.Point): L.Point[] {
  return Array.from({ length: count }, (_, i) => {
    const row = Math.floor(i / SPREAD_PER_ROW);
    const inRow = Math.min(SPREAD_PER_ROW, count - row * SPREAD_PER_ROW);
    const col = i % SPREAD_PER_ROW;
    return L.point(
      center.x + (col - (inRow - 1) / 2) * SPREAD_DX,
      center.y - SPREAD_FIRST_ROW - row * SPREAD_DY,
    );
  });
}

interface GroupInfo { tier: PriceTier; price: string; cheapest: boolean }

function groupInfo(cluster: L.MarkerCluster): GroupInfo {
  let best: L.Marker | null = null;
  let cheapest = false;
  for (const m of cluster.getAllChildMarkers()) {
    if (m.options.cheapest === true) cheapest = true;
    if (best === null || (m.options.price ?? Infinity) < (best.options.price ?? Infinity)) best = m;
  }
  return { tier: best?.options.tier ?? 't3', price: formatPriceShort(best?.options.price ?? 0), cheapest };
}

function createGroupIcon(cluster: L.MarkerCluster): L.DivIcon {
  const { tier, price, cheapest } = groupInfo(cluster);
  return L.divIcon({
    html: `<span class="pin-group__count">${cluster.getChildCount()}</span>` +
      `<span class="pin-group__price" aria-hidden="true">${price}</span>`,
    className: `pin-group pin-group--${tier}${cheapest ? ' pin-group--cheapest' : ''}`,
    iconSize: [GROUP_SIZE_PX, GROUP_SIZE_PX],
  });
}

function zoomPadding(mapHeight: number, inset: number): L.FitBoundsOptions {
  const bottom = PAD_SIDE + inset;
  if (PAD_TOP + bottom > mapHeight / 2) {
    return { paddingTopLeft: [PAD_SMALL, PAD_SMALL], paddingBottomRight: [PAD_SMALL, PAD_SMALL] };
  }
  return { paddingTopLeft: [PAD_SIDE, PAD_TOP], paddingBottomRight: [PAD_SIDE, bottom] };
}

export function createPinGroups(opts: { animate: boolean; bottomInset: () => number }): L.MarkerClusterGroup {
  const group = new PinGroup({
    maxClusterRadius: GROUP_RADIUS_PX,
    animate: opts.animate,
    iconCreateFunction: createGroupIcon,
    clusterLabel: (cluster) => {
      const { price, cheapest } = groupInfo(cluster);
      return S.pinGroup(cluster.getChildCount(), price, cheapest);
    },
    showCoverageOnHover: false,
    zoomToBoundsOnClick: false,
    spiderfyShapePositions: spreadPositions,
    spiderfiedClusterOpacity: 1,
  });

  group.on('clusterclick clusterkeypress', (e: L.LeafletEvent) => {
    const original = (e as L.LeafletKeyboardEvent).originalEvent;
    if (e.type === 'clusterkeypress' && original.key !== 'Enter') return;
    const cluster = e.layer as L.MarkerCluster;
    // Only groups that cannot separate have aria-expanded; the library spreads those.
    if (cluster.getElement()?.hasAttribute('aria-expanded')) return;
    const map = (e.target as { _map: L.Map })._map;
    cluster.zoomToBounds({
      ...zoomPadding(map.getContainer().clientHeight, opts.bottomInset()),
      animate: opts.animate,
    });
  });

  return group;
}
