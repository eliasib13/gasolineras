import type { Component } from '../types';
import { AREAS, type AreaMode } from '../data/areas';
import { normalizeText } from '../domain/search';
import { h } from './dom';
import { S } from './strings';
import './areaPicker.css';

interface Props {
  open: boolean;
  current: string | null;
  mode: AreaMode;
  showAuto: boolean;
}

const es = (a: string, b: string): number => a.localeCompare(b, 'es');

export function createAreaPicker(handlers: {
  onSelect(id: string): void;
  onAuto(): void;
  onClose(): void;
}): Component<Props> {
  const closeBtn = h('button', { class: 'area-picker-close', type: 'button', 'aria-label': S.areaPickerClose }, '×');
  const title = h('h2', { class: 'area-picker-title' }, S.areaPickerTitle);
  const input = h('input', {
    type: 'search',
    class: 'area-search',
    placeholder: S.areaSearchPlaceholder,
    'aria-label': S.areaSearchLabel,
    autocomplete: 'off',
  });
  const autoSlot = h('div', { class: 'area-auto-slot' });
  const list = h('div', { class: 'area-list' });
  const el = h(
    'dialog',
    { class: 'area-picker', 'aria-label': S.areaPickerTitle },
    h('div', { class: 'area-picker-head' }, title, closeBtn),
    input,
    autoSlot,
    list,
  );

  let current: string | null = null;
  let mode: AreaMode = 'fixed';
  let showAuto = false;
  let isOpen = false;

  const regions = [...new Set(AREAS.map((a) => a.region))].sort(es);

  function hide(): void {
    if (typeof el.close === 'function') el.close();
    el.removeAttribute('open');
  }

  function renderList(): void {
    const raw = input.value;
    const q = normalizeText(raw.trim());
    const groups: HTMLElement[] = [];
    for (const region of regions) {
      const items = AREAS.filter(
        (a) =>
          a.region === region &&
          (q === '' || [a.name, a.region, ...a.aliases].some((t) => normalizeText(t).includes(q))),
      ).sort((a, b) => es(a.name, b.name));
      if (items.length === 0) continue;
      const buttons = items.map((a) => {
        const b = h(
          'button',
          { class: 'area-option', type: 'button', 'aria-current': a.id === current ? 'true' : null },
          a.name,
        );
        b.addEventListener('click', () => {
          handlers.onSelect(a.id);
          hide();
        });
        return b;
      });
      groups.push(h('section', { class: 'area-group' }, h('h3', undefined, region), ...buttons));
    }
    if (groups.length === 0) list.replaceChildren(h('p', { class: 'area-empty' }, S.areaNoMatch(raw.trim())));
    else list.replaceChildren(...groups);
  }

  function renderAuto(): void {
    if (!showAuto) {
      autoSlot.replaceChildren();
      return;
    }
    const b = h(
      'button',
      { class: 'area-auto', type: 'button', 'aria-pressed': mode === 'auto' ? 'true' : 'false' },
      h('span', { class: 'area-auto-name' }, S.areaAuto),
      h('span', { class: 'area-auto-help' }, S.areaAutoHelp),
    );
    b.addEventListener('click', () => {
      handlers.onAuto();
      hide();
    });
    autoSlot.replaceChildren(b);
  }

  closeBtn.addEventListener('click', () => {
    hide();
    handlers.onClose();
  });
  el.addEventListener('cancel', () => handlers.onClose());
  input.addEventListener('input', renderList);

  function update(props: Props): void {
    current = props.current;
    mode = props.mode;
    showAuto = props.showAuto;
    if (props.open && !isOpen) input.value = '';
    renderAuto();
    renderList();
    if (props.open && !el.hasAttribute('open')) {
      if (typeof el.showModal === 'function') el.showModal();
      else el.setAttribute('open', '');
    } else if (!props.open && el.hasAttribute('open')) {
      hide();
    }
    isOpen = props.open;
  }

  return { el, update };
}
