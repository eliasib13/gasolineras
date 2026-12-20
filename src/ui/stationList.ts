import type { Component, ListScope, FetchErrorKind, FuelDef, GeoStatus, SortBy, StationListItem, AppState } from '../types';
import { h } from './dom';
import { S } from './strings';
import { formatDistance, formatPrice } from '../domain/format';
import './stationList.css';

export interface StationListProps {
  status: AppState['status'];
  lastError: FetchErrorKind | null;
  items: StationListItem[];
  fuel: FuelDef;
  sortBy: SortBy;
  canSortByDistance: boolean;
  geoStatus: GeoStatus;
  query: string;
  scope: ListScope;
  favoriteTotal: number;
  favoriteInArea: number;     // favourites among the loaded stations
  areaName: string | null;    // null when no area is chosen
  locating: boolean;
}

// Every displayed value of a row: the row is rebuilt only when this changes.
function rowKey(item: StationListItem): string {
  const s = item.station;
  return JSON.stringify([
    s.brand,
    s.address,
    s.municipality,
    formatPrice(item.price),
    item.distanceKm !== null ? formatDistance(item.distanceKm) : null,
    item.tier,
    item.isCheapest,
    item.openState,
    item.favorite,
  ]);
}

function emptyMessage(p: StationListProps, areaName: string): string {
  const fav = p.scope === 'favorites';
  if (fav && p.favoriteTotal === 0) return S.noFavorites;
  if (fav && p.favoriteInArea === 0) return S.noFavoritesInArea(areaName);
  const q = p.query.trim();
  if (q !== '') return S.noStationsMatch(q);
  return fav ? S.noFavoritesForFuel(p.fuel.label) : S.noStationsForFuel(p.fuel.label);
}

const pressed = (on: boolean): string => (on ? 'true' : 'false');

/** Why distance sorting is off; empty when it is on. */
function hintText(p: StationListProps): string {
  if (p.canSortByDistance) return '';
  return p.geoStatus === 'pending' ? S.locationPending : S.locationDenied;
}

function badges(item: StationListItem): HTMLElement {
  return h(
    'span',
    { class: 'badges' },
    item.openState === 'open' ? h('span', { class: 'badge badge--open' }, S.open) : null,
    item.openState === 'closed' ? h('span', { class: 'badge badge--closed' }, S.closed) : null,
    item.isCheapest ? h('span', { class: 'badge badge--cheapest' }, S.cheapest) : null,
  );
}

function favoriteButton(favorite: boolean, onToggle: () => void): HTMLElement {
  const star = h(
    'button',
    {
      type: 'button',
      class: 'fav-btn',
      'aria-pressed': pressed(favorite),
      'aria-label': favorite ? S.favoriteRemove : S.favoriteAdd,
    },
    favorite ? '★' : '☆',
  );
  star.addEventListener('click', onToggle);
  return star;
}

function stationRow(item: StationListItem, onSelect: (id: string) => void, onToggleFavorite: (id: string) => void): HTMLElement {
  const s = item.station;
  const brand = s.brand || S.unbranded;
  const distance = item.distanceKm !== null ? formatDistance(item.distanceKm) : null;
  const label = [brand, formatPrice(item.price), distance].filter(Boolean).join(', ');
  const b = h(
    'button',
    { class: 'station-row', type: 'button', 'aria-label': label },
    h(
      'span',
      { class: 'station-row__main' },
      h('span', { class: 'station-row__brand' }, brand),
      h('span', { class: 'station-row__addr' }, `${s.address} · ${s.municipality}`),
      distance !== null ? h('span', { class: 'station-row__dist' }, distance) : null,
      badges(item),
    ),
    h('span', { class: `price price--${item.tier}` }, formatPrice(item.price)),
  );
  b.addEventListener('click', () => onSelect(s.id));
  return h('li', { class: 'station-item' }, b, favoriteButton(item.favorite, () => onToggleFavorite(s.id)));
}

function errorState(lastError: FetchErrorKind | null, onRetry: () => void): HTMLElement {
  const retry = h('button', { type: 'button', class: 'retry-btn' }, S.retry);
  retry.addEventListener('click', () => onRetry());
  return h(
    'div',
    { class: 'list-state' },
    h('p', {}, S.loadFailed),
    lastError ? h('p', { class: 'list-state__detail' }, S.errorText(lastError)) : null,
    retry,
  );
}

export function createStationList(handlers: {
  onSelect(id: string): void;
  onSort(s: SortBy): void;
  onRetry(): void;
  onSearch(q: string): void;
  onSearchFocus(): void;
  onScope(scope: ListScope): void;
  onToggleFavorite(id: string): void;
  onChooseArea?(): void;
}): Component<StationListProps> {
  const title = h('h2', { class: 'list-title' });
  const nearest = h('button', { type: 'button', class: 'seg', 'aria-pressed': 'false' }, S.sortNearest);
  const cheapest = h('button', { type: 'button', class: 'seg', 'aria-pressed': 'true' }, S.sortCheapest);
  nearest.addEventListener('click', () => handlers.onSort('distance'));
  cheapest.addEventListener('click', () => handlers.onSort('price'));
  const scopeAll = h('button', { type: 'button', class: 'seg', 'aria-pressed': 'true' }, S.scopeAll);
  const scopeFav = h('button', { type: 'button', class: 'seg', 'aria-pressed': 'false' }, S.scopeFavorites);
  scopeAll.addEventListener('click', () => handlers.onScope('all'));
  scopeFav.addEventListener('click', () => handlers.onScope('favorites'));
  const input = h('input', {
    type: 'search',
    class: 'list-search__input',
    'aria-label': S.searchLabel,
    placeholder: S.searchPlaceholder,
    autocomplete: 'off',
    autocapitalize: 'off',
    spellcheck: 'false',
    enterkeyhint: 'search',
  });
  const clear = h('button', { type: 'button', class: 'list-search__clear', 'aria-label': S.searchClear }, '×');
  clear.hidden = true;
  input.addEventListener('input', () => handlers.onSearch(input.value));
  input.addEventListener('focus', () => handlers.onSearchFocus());
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') input.blur();
  });
  clear.addEventListener('click', () => {
    handlers.onSearch('');
    input.focus();
  });
  const search = h('div', { class: 'list-search' }, input, clear);
  const hint = h('p', { class: 'list-hint' });
  const content = h('div', { class: 'list-content' });
  const header = h(
    'div',
    { class: 'list-header' },
    title,
    search,
    h('div', { class: 'segmented segmented--scope', role: 'group', 'aria-label': S.scopeLabel }, scopeAll, scopeFav),
    h('div', { class: 'segmented', role: 'group' }, nearest, cheapest),
    hint,
  );
  const el = h('div', { class: 'station-list-wrap' }, header, content);

  const chooseArea = h('button', { type: 'button', class: 'choose-area-btn' }, S.chooseArea);
  chooseArea.addEventListener('click', () => handlers.onChooseArea?.());
  const locatingText = h('p', {});
  const noArea = h('div', { class: 'list-state' }, locatingText, h('p', {}, S.chooseAreaHelp), chooseArea);

  const ul = h('ul', { class: 'station-list' });
  let rows = new Map<string, { key: string; li: HTMLElement }>();

  // Re-attaching a node drops its focus, so skip it when it is already shown.
  function show(node: HTMLElement): void {
    if (content.firstChild !== node) content.replaceChildren(node);
  }

  function updateRows(items: StationListItem[]): void {
    const prevIds = [...rows.keys()];
    const sameOrder = prevIds.length === items.length && items.every((item, i) => item.station.id === prevIds[i]);
    const next: typeof rows = new Map();
    for (const item of items) {
      const id = item.station.id;
      const key = rowKey(item);
      const old = rows.get(id);
      if (old && old.key === key) {
        next.set(id, old);
        continue;
      }
      const li = stationRow(item, handlers.onSelect, handlers.onToggleFavorite);
      if (old && sameOrder) old.li.replaceWith(li);
      next.set(id, { key, li });
    }
    rows = next;
    if (!sameOrder) ul.replaceChildren(...Array.from(next.values(), (r) => r.li));
  }

  function update(p: StationListProps): void {
    if (input.value !== p.query) input.value = p.query;
    clear.hidden = p.query === '';
    title.textContent = S.stationsCount(p.items.length, p.fuel.label);
    scopeAll.setAttribute('aria-pressed', pressed(p.scope === 'all'));
    scopeFav.setAttribute('aria-pressed', pressed(p.scope === 'favorites'));
    nearest.setAttribute('aria-pressed', pressed(p.sortBy === 'distance'));
    cheapest.setAttribute('aria-pressed', pressed(p.sortBy === 'price'));
    nearest.disabled = !p.canSortByDistance;
    hint.textContent = hintText(p);
    hint.hidden = p.canSortByDistance;

    if (p.areaName === null) {
      locatingText.textContent = p.locating ? S.locationPending : '';
      locatingText.hidden = !p.locating;
      show(noArea);
    } else if (p.status === 'loading') {
      content.replaceChildren(h('p', { class: 'list-state' }, S.loading));
    } else if (p.status === 'error') {
      content.replaceChildren(errorState(p.lastError, handlers.onRetry));
    } else if (p.items.length === 0) {
      content.replaceChildren(h('p', { class: 'list-state' }, emptyMessage(p, p.areaName)));
    } else {
      updateRows(p.items);
      show(ul);
    }
  }

  return { el, update };
}
