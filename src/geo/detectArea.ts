import { AREAS, type AreaId } from '../data/areas';
import { AREA_INDEX } from '../data/areaIndex';
import { haversineKm } from '../domain/geo';
import type { LatLon } from '../types';

export const MAX_DISTANCE_KM = 40;
export const HYSTERESIS_KM = 5;
export type AreaIndex = Partial<typeof AREA_INDEX>;

/** Nearest known point of an area, or null when the area has none. */
function distanceTo(pos: LatLon, points: readonly (readonly [number, number])[] | undefined): number | null {
  if (!points || points.length === 0) return null;
  let best = Infinity;
  for (const [lat, lon] of points) {
    const d = haversineKm(pos, { lat, lon });
    if (d < best) best = d;
  }
  return best;
}

/** The area the position most likely belongs to, or null when it is outside every area. */
export function detectArea(pos: LatLon, current: AreaId | null, index: AreaIndex = AREA_INDEX): AreaId | null {
  let nearest: AreaId | null = null;
  let nearestKm = Infinity;
  let currentKm: number | null = null;
  for (const { id } of AREAS) {
    const d = distanceTo(pos, index[id]);
    if (d === null) continue;
    if (id === current) currentKm = d;
    if (d < nearestKm) {
      nearestKm = d;
      nearest = id;
    }
  }
  if (nearest === null || nearestKm > MAX_DISTANCE_KM) return null;
  if (currentKm !== null && currentKm <= MAX_DISTANCE_KM && currentKm <= nearestKm + HYSTERESIS_KM) {
    return current;
  }
  return nearest;
}
