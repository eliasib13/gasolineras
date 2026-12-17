/// <reference types="leaflet.markercluster" />
import L from 'leaflet';
import { MarkerClusterGroup } from 'leaflet.markercluster';
import { S } from '../ui/strings';

declare module 'leaflet' {
  interface MarkerOptions {
    /** The station has the lowest price: its group shows the coin badge. */
    cheapest?: boolean;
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

function hasCheapest(cluster: L.MarkerCluster): boolean {
  return cluster.getAllChildMarkers().some((m) => m.options.cheapest === true);
}

function createGroupIcon(cluster: L.MarkerCluster): L.DivIcon {
  return L.divIcon({
    html: String(cluster.getChildCount()),
    className: hasCheapest(cluster) ? 'pin-group pin-group--cheapest' : 'pin-group',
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
    clusterLabel: (cluster) => S.pinGroup(cluster.getChildCount(), hasCheapest(cluster)),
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
