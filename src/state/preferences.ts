import { isAreaId, type AreaId, type AreaMode } from '../data/areas';
import { isFuelId } from '../fuels';
import type { FuelId, ListScope, SortBy } from '../types';

export const PREFS_KEY = 'tgp:prefs:v1';
export type StorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

export interface SavedPrefs {
  fuel?: FuelId;
  sortBy?: SortBy;
  scope?: ListScope;
  area?: AreaId;
  areaMode?: AreaMode;
}

export function loadPrefs(storage: StorageLike | null): SavedPrefs {
  try {
    if (!storage) return {};
    const raw = storage.getItem(PREFS_KEY);
    if (raw === null) return {};
    const obj: unknown = JSON.parse(raw);
    if (typeof obj !== 'object' || obj === null || Array.isArray(obj)) return {};
    const o = obj as Record<string, unknown>;
    const out: SavedPrefs = {};
    if (isFuelId(o.fuel)) out.fuel = o.fuel;
    if (o.sortBy === 'distance' || o.sortBy === 'price') out.sortBy = o.sortBy;
    if (o.scope === 'all' || o.scope === 'favorites') out.scope = o.scope;
    if (isAreaId(o.area)) out.area = o.area;
    if (o.areaMode === 'auto' || o.areaMode === 'fixed') out.areaMode = o.areaMode;
    return out;
  } catch {
    return {};
  }
}

export function savePrefs(
  storage: StorageLike | null,
  prefs: { fuel: FuelId; sortBy: SortBy; scope?: ListScope; area: AreaId | null; areaMode: AreaMode },
): void {
  try {
    const out: SavedPrefs = { fuel: prefs.fuel, sortBy: prefs.sortBy };
    if (prefs.scope !== undefined) out.scope = prefs.scope;
    if (prefs.area !== null) out.area = prefs.area;
    out.areaMode = prefs.areaMode;
    storage?.setItem(PREFS_KEY, JSON.stringify(out));
  } catch {
    /* ignore */
  }
}
