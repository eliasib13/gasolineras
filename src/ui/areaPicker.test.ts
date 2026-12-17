import { describe, it, expect, vi, afterEach } from 'vitest';
import { createAreaPicker } from './areaPicker';
import { AREAS } from '../data/areas';

type Props = Parameters<ReturnType<typeof createAreaPicker>['update']>[0];

const base = (over: Partial<Props> = {}): Props =>
  ({ open: true, current: null, mode: 'fixed', showAuto: false, ...over }) as Props;

function make(over: Partial<Props> = {}) {
  const handlers = { onSelect: vi.fn(), onAuto: vi.fn(), onClose: vi.fn() };
  const c = createAreaPicker(handlers);
  c.update(base(over));
  return { c, handlers, el: c.el as HTMLDialogElement };
}

const options = (el: HTMLElement): HTMLButtonElement[] =>
  Array.from(el.querySelectorAll<HTMLButtonElement>('button.area-option'));
const search = (el: HTMLElement): HTMLInputElement => el.querySelector('input[type="search"]')!;
const type = (el: HTMLElement, v: string): void => {
  const i = search(el);
  i.value = v;
  i.dispatchEvent(new Event('input', { bubbles: true }));
};
const names = (el: HTMLElement): string[] => options(el).map((b) => b.textContent!.trim());
const es = (a: string, b: string): number => a.localeCompare(b, 'es');

const proto = HTMLDialogElement.prototype as unknown as Record<string, unknown>;
const original = Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, 'showModal');
const originalClose = Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, 'close');
afterEach(() => {
  if (original) Object.defineProperty(HTMLDialogElement.prototype, 'showModal', original);
  else delete proto.showModal;
  if (originalClose) Object.defineProperty(HTMLDialogElement.prototype, 'close', originalClose);
  else delete proto.close;
});

function stubClose() {
  const close = vi.fn(function (this: HTMLDialogElement) {
    this.removeAttribute('open');
  });
  Object.defineProperty(HTMLDialogElement.prototype, 'close', { value: close, configurable: true, writable: true });
  return close;
}

describe('createAreaPicker', () => {
  it('root is a dialog.area-picker with title, close button and labelled search box', () => {
    const { el } = make();
    expect(el.tagName).toBe('DIALOG');
    expect(el.classList.contains('area-picker')).toBe(true);
    expect(el.textContent).toContain('Elige tu zona');
    const close = el.querySelector<HTMLButtonElement>('button.area-picker-close')!;
    expect(close).not.toBeNull();
    expect(close.getAttribute('aria-label') ?? close.textContent).toContain('Cerrar');
    expect(search(el).placeholder).toBe('Buscar provincia o isla');
    expect(el.querySelector('[aria-label="Buscar zona"]') ?? el.querySelector('label')).not.toBeNull();
  });

  it('lists all 60 areas, grouped by region, with regions and areas sorted in Spanish order', () => {
    const { el } = make();
    expect(AREAS.length).toBe(60);
    expect(options(el).length).toBe(60);
    const regions = [...new Set(AREAS.map((a) => a.region))].sort(es);
    const expected = regions.flatMap((r) =>
      AREAS.filter((a) => a.region === r).map((a) => a.name).sort(es),
    );
    expect(names(el)).toEqual(expected);
    const headings = Array.from(el.querySelectorAll('.area-group h3')).map((h) => h.textContent!.trim());
    expect(headings).toEqual(regions);
  });

  it('marks only the current area with aria-current="true"', () => {
    const { el } = make({ current: 'tenerife' });
    const current = options(el).filter((b) => b.getAttribute('aria-current') === 'true');
    expect(current.length).toBe(1);
    expect(current[0]!.textContent!.trim()).toBe('Tenerife');
    expect(options(el).filter((b) => b.hasAttribute('aria-current')).length).toBe(1);
  });

  it('search is accent, case and alias insensitive', () => {
    const { el } = make();
    type(el, 'gerona');
    expect(names(el)).toEqual(['Girona']);
    type(el, 'GIRONA');
    expect(names(el)).toEqual(['Girona']);
    type(el, 'lerida');
    expect(names(el)).toEqual(['Lleida']);
  });

  it('search ignores surrounding spaces, so " gerona " finds Girona', () => {
    const { el } = make();
    type(el, ' gerona ');
    expect(names(el)).toEqual(['Girona']);
  });

  it('"palmas" finds three islands', () => {
    const { el } = make();
    type(el, 'palmas');
    const expected = AREAS.filter((a) => (a.aliases as readonly string[]).includes('Las Palmas')).map((a) => a.name);
    expect(names(el).length).toBe(3);
    expect(names(el).sort(es)).toEqual(expected.sort(es));
  });

  it('shows the empty text when nothing matches, and no options', () => {
    const { el } = make();
    type(el, 'zzzz');
    expect(options(el).length).toBe(0);
    expect(el.textContent).toContain('Ninguna zona coincide con «zzzz».');
    type(el, '');
    expect(options(el).length).toBe(60);
    expect(el.textContent).not.toContain('Ninguna zona coincide');
  });

  it('choosing an area calls onSelect(id) once and closes the dialog', () => {
    const { el, handlers } = make();
    type(el, 'girona');
    options(el)[0]!.click();
    const girona = AREAS.find((a) => a.name === 'Girona')!;
    expect(handlers.onSelect).toHaveBeenCalledTimes(1);
    expect(handlers.onSelect).toHaveBeenCalledWith(girona.id);
    expect(el.open).toBe(false);
    expect(handlers.onClose).not.toHaveBeenCalled();
  });

  it('choosing an area calls the dialog close() when the browser has it', () => {
    const close = stubClose();
    const { el } = make();
    type(el, 'girona');
    options(el)[0]!.click();
    expect(close).toHaveBeenCalledTimes(1);
    expect(el.hasAttribute('open')).toBe(false);
  });

  it('close button calls the dialog close() when the browser has it', () => {
    const close = stubClose();
    const { el } = make();
    el.querySelector<HTMLButtonElement>('button.area-picker-close')!.click();
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('close button calls onClose and closes the dialog', () => {
    const { el, handlers } = make();
    el.querySelector<HTMLButtonElement>('button.area-picker-close')!.click();
    expect(handlers.onClose).toHaveBeenCalledTimes(1);
    expect(el.open).toBe(false);
    expect(handlers.onSelect).not.toHaveBeenCalled();
  });

  it('the cancel event (Escape) calls onClose', () => {
    const { el, handlers } = make();
    el.dispatchEvent(new Event('cancel', { cancelable: true }));
    expect(handlers.onClose).toHaveBeenCalledTimes(1);
  });

  it('reopening clears the search', () => {
    const { c, el } = make();
    type(el, 'girona');
    expect(options(el).length).toBe(1);
    c.update(base({ open: false }));
    expect(el.open).toBe(false);
    c.update(base({ open: true }));
    expect(el.open).toBe(true);
    expect(search(el).value).toBe('');
    expect(options(el).length).toBe(60);
  });

  it('showAuto false has no "Automática"', () => {
    const { el } = make({ showAuto: false });
    expect(el.textContent).not.toContain('Automática');
    expect(el.querySelector('button.area-auto')).toBeNull();
  });

  it('showAuto true shows "Automática" first, pressed in auto mode, and calls onAuto', () => {
    const { el, handlers } = make({ showAuto: true, mode: 'auto' });
    const auto = el.querySelector<HTMLButtonElement>('button.area-auto')!;
    expect(auto.textContent).toContain('Automática');
    expect(auto.getAttribute('aria-pressed')).toBe('true');
    const all = Array.from(el.querySelectorAll('button.area-auto, button.area-option'));
    expect(all[0]).toBe(auto);
    auto.click();
    expect(handlers.onAuto).toHaveBeenCalledTimes(1);
    expect(handlers.onSelect).not.toHaveBeenCalled();
  });

  it('Automática is not pressed in fixed mode', () => {
    const { el } = make({ showAuto: true, mode: 'fixed', current: '28' });
    expect(el.querySelector('button.area-auto')!.getAttribute('aria-pressed')).toBe('false');
  });

  it('works without showModal by setting the open attribute', () => {
    delete proto.showModal;
    Object.defineProperty(HTMLDialogElement.prototype, 'showModal', { value: undefined, configurable: true });
    const { el } = make({ open: true });
    expect(el.hasAttribute('open')).toBe(true);
  });

  it('uses showModal when present', () => {
    const showModal = vi.fn(function (this: HTMLDialogElement) {
      this.setAttribute('open', '');
    });
    Object.defineProperty(HTMLDialogElement.prototype, 'showModal', { value: showModal, configurable: true });
    const { el } = make({ open: true });
    expect(showModal).toHaveBeenCalledTimes(1);
    expect(el.open).toBe(true);
  });
});
