import type { AppState, StationsResult } from '../types';
import type { StorageLike } from '../state/preferences';
import type { Store } from '../state/store';
import { FetchError } from '../data/api';
import type { AreaId } from '../data/areas';
import { loadCachedStations, saveCachedStations } from '../state/stationCache';

interface ActiveRequest {
  area: AreaId;
  controller: AbortController;
  promise: Promise<void>;
}

export interface Refresher {
  /** Loads the current area's prices; a load of the same area already under way is shared. */
  refresh(): Promise<void>;
  /** Drops the load under way, if any. */
  abort(): void;
}

/** The saved prices of `area` as a state patch, or null when the saved ones are another area's. */
export function cachedPatch(storage: StorageLike | null, area: AreaId): Partial<AppState> | null {
  const cached = loadCachedStations(storage);
  if (cached?.area !== area) return null;
  return {
    stations: cached.stations,
    sourceDate: cached.sourceDate,
    fetchedAt: cached.fetchedAt,
    status: 'ready',
    dataSource: 'cache',
  };
}

/** The state after a successful load: the selection stays only if its station is still there. */
export function livePatch(result: StationsResult, selectedId: string | null): Partial<AppState> {
  return {
    stations: result.stations,
    sourceDate: result.sourceDate,
    fetchedAt: result.fetchedAt,
    status: 'ready',
    dataSource: 'live',
    lastError: null,
    refreshing: false,
    selectedId: selectedId !== null && result.stations.some((x) => x.id === selectedId) ? selectedId : null,
  };
}

export function failurePatch(err: unknown): Partial<AppState> {
  return { lastError: err instanceof FetchError ? err.kind : 'network', refreshing: false };
}

export function createRefresher(ctx: {
  store: Store<AppState>;
  storage: StorageLike | null;
  fetchStations: (area: AreaId, signal: AbortSignal) => Promise<StationsResult>;
  isDestroyed: () => boolean;
}): Refresher {
  const { store, storage } = ctx;
  let active: ActiveRequest | null = null;

  function abort(): void {
    const old = active;
    active = null;
    old?.controller.abort();
  }

  function request(area: AreaId, signal: AbortSignal): Promise<StationsResult> {
    try {
      return ctx.fetchStations(area, signal);
    } catch (e) {
      return Promise.reject(e);
    }
  }

  function onFailure(area: AreaId, err: unknown): void {
    store.setState(failurePatch(err));
    if (store.getState().stations.length === 0) {
      store.setState(cachedPatch(storage, area) ?? { status: 'error' });
    }
  }

  function refresh(): Promise<void> {
    const { area } = store.getState();
    if (area === null) return Promise.resolve();
    if (active?.area === area) return active.promise;
    abort();
    store.setState({ refreshing: true });
    const controller = new AbortController();
    // Aborting only saves data: this check is what keeps a late answer out.
    const current = (): boolean => !ctx.isDestroyed() && active === mine;
    const promise = request(area, controller.signal)
      .then(
        (result) => {
          if (!current()) return;
          store.setState(livePatch(result, store.getState().selectedId));
          saveCachedStations(storage, area, result);
        },
        (err: unknown) => {
          if (current()) onFailure(area, err);
        },
      )
      .then(() => {
        if (active === mine) active = null;
      });
    const mine: ActiveRequest = { area, controller, promise };
    active = mine;
    return promise;
  }

  return { refresh, abort };
}
