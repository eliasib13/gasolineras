import type { AreaId, AreaMode } from '../data/areas';
import { loadFavorites } from './favorites';
import { loadPrefs, PREFS_KEY, type StorageLike } from './preferences';
import { loadCachedStations } from './stationCache';

function hasPrefsEntry(storage: StorageLike | null): boolean {
  try {
    return storage !== null && storage.getItem(PREFS_KEY) !== null;
  } catch {
    return false;
  }
}

export function initialArea(storage: StorageLike | null): { area: AreaId | null; areaMode: AreaMode } {
  const prefs = loadPrefs(storage);
  if (prefs.area !== undefined) return { area: prefs.area, areaMode: prefs.areaMode ?? 'fixed' };
  if (prefs.areaMode !== undefined) return { area: null, areaMode: 'auto' };

  const cache = loadCachedStations(storage);
  if (cache) return { area: cache.area, areaMode: 'auto' };
  // Existing users from before areas existed only ever saw Tenerife.
  if (hasPrefsEntry(storage) || loadFavorites(storage).length > 0) return { area: 'tenerife', areaMode: 'auto' };
  return { area: null, areaMode: 'auto' };
}
