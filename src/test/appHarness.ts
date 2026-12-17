import { afterEach, beforeEach, expect, vi, type Mock } from 'vitest';
import { createApp } from '../app';
import type { App, AppDeps } from '../app';
import { FetchError } from '../data/api';
import type { AreaId } from '../data/areas';
import { CANARY_TZ, formatWhen } from '../domain/time';
import type { MapView } from '../map/mapView';
import { PREFS_KEY } from '../state/preferences';
import { saveCachedStations } from '../state/stationCache';
import type { FetchErrorKind, MarkerViewModel, Station, StationsResult } from '../types';
import { makeStation } from './factories';

export const START = new Date('2026-11-23T23:00:00Z');
export const SOURCE_DATE = new Date('2026-11-23T22:36:13Z');

export const stA = makeStation({ id: 'A', brand: 'ALFA', lat: 28.1, lon: -16.7, prices: { g95: 1.5 } });
export const stB = makeStation({ id: 'B', brand: 'BETA', lat: 28.3, lon: -16.4, prices: { g95: 1.4 } });
export const stC = makeStation({ id: 'C', brand: 'CEPSA', lat: 28.2, lon: -16.5, prices: { diesel: 1.6 } });

export function result(stations: Station[]): StationsResult {
  return { stations, sourceDate: SOURCE_DATE, fetchedAt: new Date(Date.now()) };
}

export function fetchError(kind: FetchErrorKind): Error {
  return new FetchError(kind);
}

export function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

export function memoryStorage() {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => (m.has(k) ? (m.get(k) as string) : null),
    setItem: vi.fn((k: string, v: string) => {
      m.set(k, v);
    }),
    removeItem: (k: string) => {
      m.delete(k);
    },
    map: m,
  };
}
export type MemoryStorage = ReturnType<typeof memoryStorage>;

export type FetchStations = (area: AreaId, signal: AbortSignal) => Promise<StationsResult>;

export interface PendingRequest {
  area: AreaId;
  signal: AbortSignal;
  resolve: (r: StationsResult) => void;
  reject: (e: unknown) => void;
}

/** A fetch whose every request stays pending until the test settles it. */
export function pendingFetch(): { fetch: FetchStations; requests: PendingRequest[] } {
  const requests: PendingRequest[] = [];
  return {
    requests,
    fetch: (area, signal) => {
      const d = deferred<StationsResult>();
      requests.push({ area, signal, resolve: d.resolve, reject: d.reject });
      return d.promise;
    },
  };
}

export interface Harness {
  app: App;
  root: HTMLElement;
  fetchStations: Mock<FetchStations>;
  map: { [K in keyof MapView]: Mock<MapView[K]> };
  createMapView: Mock<AppDeps['createMapView']>;
  mapContainerState: { connectedUnderRoot: boolean | null; childCountAtCall: number | null };
  markerClick: (id: string) => void;
  geo: {
    /** `acc` null: the browser does not say how accurate the position is. */
    success: (lat: number, lon: number, acc?: number | null) => void;
    error: (code: number) => void;
    clearWatch: Mock;
    watchPosition: Mock;
  };
  storage: MemoryStorage;
  win: EventTarget;
  doc: EventTarget & { visibilityState: string };
}

let started: Harness[] = [];
/** Queued animation frames. Emptied before each test. */
export const rafQueue: FrameRequestCallback[] = [];

/**
 * Registers the hooks the harness needs. Call it once at the top of each test file: with
 * `isolate: false` this module is evaluated only once, so it cannot register them on import.
 */
export function useAppHarness(): void {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(START);
    rafQueue.length = 0;
    const raf = (cb: FrameRequestCallback) => {
      rafQueue.push(cb);
      return rafQueue.length;
    };
    vi.stubGlobal('requestAnimationFrame', raf);
    (window as unknown as { requestAnimationFrame: typeof raf }).requestAnimationFrame = raf;
  });

  afterEach(() => {
    for (const h of started) {
      h.app.destroy();
      h.root.remove();
    }
    started = [];
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });
}

export async function flush() {
  await vi.advanceTimersByTimeAsync(0);
}

export interface SetupOptions {
  fetch?: FetchStations;
  storage?: MemoryStorage | null;
  prepare?: (storage: MemoryStorage) => void;
  online?: boolean;
  /** false: do not store an area, so the storage holds exactly what the test puts in it. */
  seedArea?: boolean;
  /** false: a browser without geolocation. */
  geolocation?: boolean;
}

export function setup(opts: SetupOptions = {}): Harness {
  const root = document.createElement('div');
  document.body.appendChild(root);
  const storage = opts.storage === undefined ? memoryStorage() : opts.storage;
  if (storage && opts.seedArea !== false && !storage.map.has(PREFS_KEY)) {
    storage.map.set(PREFS_KEY, JSON.stringify({ areaMode: 'fixed', area: 'tenerife' }));
  }
  if (storage && opts.prepare) opts.prepare(storage);
  let markerCb: (id: string) => void = () => {};
  const map: Harness['map'] = {
    setStations: vi.fn(),
    setUserPosition: vi.fn(),
    focus: vi.fn(),
    fitArea: vi.fn(),
    onMarkerClick: vi.fn((cb: (id: string) => void) => {
      markerCb = cb;
    }),
    invalidateSize: vi.fn(),
    destroy: vi.fn(),
    getCenter: vi.fn(() => ({ lat: 28.2, lon: -16.5 })),
    getZoom: vi.fn(() => 10),
  };
  const fetchStations = vi.fn<FetchStations>(opts.fetch ?? (() => Promise.resolve(result([stA, stB, stC]))));
  let onOk: (p: unknown) => void = () => {};
  let onErr: (e: unknown) => void = () => {};
  const clearWatch = vi.fn();
  const watchPosition = vi.fn((ok: (p: unknown) => void, err: (e: unknown) => void) => {
    onOk = ok;
    onErr = err;
    return 7;
  });
  const win = new EventTarget();
  // `isOnline` follows the same events the app gets, as in a browser.
  let online = opts.online ?? true;
  win.addEventListener('online', () => {
    online = true;
  });
  win.addEventListener('offline', () => {
    online = false;
  });
  const doc = Object.assign(new EventTarget(), { visibilityState: 'visible' });
  const mapContainerState: Harness['mapContainerState'] = { connectedUnderRoot: null, childCountAtCall: null };
  const createMapView = vi.fn<AppDeps['createMapView']>((el) => {
    mapContainerState.connectedUnderRoot = el.isConnected && el.parentElement === root;
    mapContainerState.childCountAtCall = root.children.length;
    return map;
  });
  const deps = {
    root,
    fetchStations,
    geolocation:
      opts.geolocation === false
        ? undefined
        : ({ watchPosition, clearWatch, getCurrentPosition: vi.fn() } as unknown as Geolocation),
    createMapView,
    storage,
    now: () => new Date(Date.now()),
    isOnline: () => online,
    win,
    doc,
    platform: 'other' as const,
  } satisfies AppDeps;
  const app = createApp(deps);
  const h: Harness = {
    app,
    root,
    fetchStations,
    map,
    createMapView,
    mapContainerState,
    markerClick: (id) => markerCb(id),
    geo: {
      success: (lat, lon, acc = 20) =>
        onOk({ coords: { latitude: lat, longitude: lon, accuracy: acc }, timestamp: Date.now() }),
      error: (code) => onErr({ code, message: 'x', PERMISSION_DENIED: 1, POSITION_UNAVAILABLE: 2, TIMEOUT: 3 }),
      clearWatch,
      watchPosition,
    },
    storage: storage as MemoryStorage,
    win,
    doc,
  };
  started.push(h);
  return h;
}

/** Closes the app and starts it again on the same storage. */
export function restart(h: Harness, opts: Omit<SetupOptions, 'storage'> = {}): Harness {
  h.app.destroy();
  h.root.remove();
  return setup({ seedArea: false, ...opts, storage: h.storage });
}

/** Hides the app (another tab or app is in front) or shows it again. */
export function setVisible(h: Harness, visible: boolean): void {
  h.doc.visibilityState = visible ? 'visible' : 'hidden';
  h.doc.dispatchEvent(new Event('visibilitychange'));
}

/** Hides the app and shows it again. */
export function returnToApp(h: Harness): void {
  setVisible(h, false);
  setVisible(h, true);
}

export const rows = (h: Harness) => Array.from(h.root.querySelectorAll('.station-row'));
export const banner = (h: Harness) => h.root.querySelector('.banner') as HTMLElement;
export const btn = (h: Harness, text: string) =>
  Array.from(h.root.querySelectorAll('button')).find((b) => b.textContent?.trim() === text) as HTMLButtonElement;
export const byLabel = (h: Harness, label: string) =>
  h.root.querySelector(`[aria-label="${label}"]`) as HTMLButtonElement;
export const lastMarkers = (h: Harness): MarkerViewModel[] => h.map.setStations.mock.lastCall![0];
export const seedCache = (storage: MemoryStorage, stations: Station[] = [stA, stB], area: AreaId = 'tenerife') => {
  saveCachedStations(storage, area, { stations, sourceDate: SOURCE_DATE, fetchedAt: new Date('2026-11-23T22:40:00Z') });
};
export const cachedWhen = () => formatWhen(SOURCE_DATE, new Date(Date.now()), CANARY_TZ);

// ---- area ----
/** The name on the area button, without the pin before it. */
export const areaLabel = (h: Harness) => h.root.querySelector('.area-btn__label')!.textContent;
export const areaDialog = (h: Harness) => h.root.querySelector<HTMLDialogElement>('dialog.area-picker');
export const isAreaDialogOpen = (h: Harness) => areaDialog(h)?.hasAttribute('open') ?? false;

/** Chooses an area from the list as a user does, opening the list when it is closed. */
export function chooseArea(h: Harness, name: string): void {
  expect(areaDialog(h), 'the app has an area dialog').not.toBeNull();
  if (!isAreaDialogOpen(h)) (h.root.querySelector('.area-btn') as HTMLButtonElement).click();
  expect(isAreaDialogOpen(h), 'the area dialog is open').toBe(true);
  const option = Array.from(areaDialog(h)!.querySelectorAll<HTMLButtonElement>('.area-option')).find(
    (b) => b.textContent === name,
  );
  expect(option, `the area dialog lists ${name}`).toBeDefined();
  option!.click();
}
