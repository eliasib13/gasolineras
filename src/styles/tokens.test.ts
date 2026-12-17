// @vitest-environment node
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const here = dirname(fileURLToPath(import.meta.url));
const read = (rel: string): string => readFileSync(resolve(here, rel), 'utf8');

const tokensCss = read('./tokens.css');
const mapCss = read('../map/map.css');
const listCss = read('../ui/stationList.css');

const tiers = [1, 2, 3, 4, 5];

function parseHex(hex: string): [number, number, number] {
  let h = hex.trim().replace(/^#/, '');
  if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  if (!/^[0-9a-fA-F]{6}$/.test(h)) throw new Error(`Unsupported colour: ${hex}`);
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)) as [number, number, number];
}

function luminance(hex: string): number {
  const [r, g, b] = parseHex(hex).map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string): number {
  const la = luminance(a);
  const lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

/** First declaration value of a custom property in the :root block (light). */
function token(name: string): string | undefined {
  const m = new RegExp(`${name}\\s*:\\s*([^;}]+)`).exec(tokensCss);
  return m?.[1]?.trim();
}

/** Resolve a colour value that may be `var(--x)` using tokens.css. */
function resolveColour(value: string): string {
  const v = /^var\(\s*(--[\w-]+)\s*\)$/.exec(value.trim());
  if (!v) return value.trim();
  const t = token(v[1]!);
  if (!t) throw new Error(`Unresolved var ${v[1]}`);
  return resolveColour(t);
}

function ruleColour(css: string, selector: string): string | undefined {
  const esc = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const m = new RegExp(`${esc}\\s*\\{[^}]*?(?<![-\\w])color\\s*:\\s*([^;}]+)`).exec(css);
  return m?.[1] ? resolveColour(m[1]) : undefined;
}

describe('tier tokens', () => {
  it.each(tiers)('defines --tier-%i-bg and --tier-%i-fg', (n) => {
    expect(token(`--tier-${n}-bg`)).toMatch(/^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/);
    expect(token(`--tier-${n}-fg`)).toMatch(/^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/);
  });

  it.each(tiers)('tier %i fg/bg contrast is at least 4.5:1', (n) => {
    const bg = token(`--tier-${n}-bg`);
    const fg = token(`--tier-${n}-fg`);
    expect(bg).toBeDefined();
    expect(fg).toBeDefined();
    expect(contrast(bg!, fg!)).toBeGreaterThanOrEqual(4.5);
  });

  it('has five distinct backgrounds', () => {
    const bgs = tiers.map((n) => token(`--tier-${n}-bg`)?.toLowerCase());
    expect(bgs.every((b) => b !== undefined)).toBe(true);
    expect(new Set(bgs).size).toBe(5);
  });
});

describe('map.css', () => {
  it.each(tiers)('defines .price-pin--t%i', (n) => {
    expect(mapCss).toMatch(new RegExp(`\\.price-pin--t${n}\\b`));
  });

  it('keeps .price-pin--cheapest', () => {
    expect(mapCss).toContain('.price-pin--cheapest');
  });
});

describe('stationList.css', () => {
  const idx = listCss.indexOf('prefers-color-scheme: dark');
  const dark = idx >= 0 ? listCss.slice(idx) : '';
  const light = idx >= 0 ? listCss.slice(0, idx) : listCss;

  it('has a dark colour-scheme block', () => {
    expect(idx).toBeGreaterThanOrEqual(0);
  });

  it.each(tiers)('.price--t%i is >= 4.5:1 on white in light mode', (n) => {
    const c = ruleColour(light, `.price--t${n}`);
    expect(c).toBeDefined();
    expect(contrast(c!, '#ffffff')).toBeGreaterThanOrEqual(4.5);
  });

  it.each(tiers)('.price--t%i is >= 4.5:1 on #15181d in dark mode', (n) => {
    const c = ruleColour(dark, `.price--t${n}`);
    expect(c).toBeDefined();
    expect(contrast(c!, '#15181d')).toBeGreaterThanOrEqual(4.5);
  });
});

describe('old tier names', () => {
  const old =
    /--tier-cheap|--tier-mid|--tier-expensive|--tier-text|price--cheap|price--mid|price--expensive|price-pin--cheap\b|price-pin--mid|price-pin--expensive/;
  it.each([
    ['tokens.css', tokensCss],
    ['map.css', mapCss],
    ['stationList.css', listCss],
  ])('%s has no old tier names', (_name, css) => {
    expect(css).not.toMatch(old);
  });
});

describe('pin group tokens', () => {
  const hex = /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;
  const ruleBody = (css: string, selector: string): string => {
    const esc = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`${esc}\\s*\\{([^}]*)\\}`).exec(css)?.[1] ?? '';
  };
  const decl = (body: string, prop: string): string | undefined =>
    new RegExp(`(?<![-\\w])${prop}\\s*:\\s*([^;]+)`).exec(body)?.[1]?.trim();

  it.each(['--group-coin-bg', '--group-coin-fg', '--group-ring'])('defines %s as a hex colour', (name) => {
    expect(token(name)).toMatch(hex);
  });

  it('removes --group-bg and --group-fg from tokens.css and map.css', () => {
    for (const css of [tokensCss, mapCss]) {
      expect(css).not.toMatch(/--group-bg/);
      expect(css).not.toMatch(/--group-fg/);
    }
  });

  it.each(tiers)('.pin-group--t%i uses its own tier background and text tokens', (n) => {
    const body = ruleBody(mapCss, `.pin-group--t${n}`);
    expect(body).not.toBe('');
    expect(body.replace(/\s+/g, '')).toContain(`background:var(--tier-${n}-bg)`);
    expect(decl(body, 'color')?.replace(/\s+/g, '')).toBe(`var(--tier-${n}-fg)`);
    for (const other of tiers.filter((t) => t !== n)) expect(body).not.toContain(`--tier-${other}-`);
  });

  it.each(tiers)('the number on a tier %i group is at least 4.5:1', (n) => {
    expect(contrast(token(`--tier-${n}-fg`)!, token(`--tier-${n}-bg`)!)).toBeGreaterThanOrEqual(4.5);
  });

  it('--group-coin-fg on --group-coin-bg is at least 4.5:1', () => {
    const bg = token('--group-coin-bg');
    const fg = token('--group-coin-fg');
    expect(bg).toBeDefined();
    expect(fg).toBeDefined();
    expect(contrast(fg!, bg!)).toBeGreaterThanOrEqual(4.5);
  });

  it.each(tiers)('on a tier %i group the badge face or its ring stands out at least 3:1', (n) => {
    const tier = token(`--tier-${n}-bg`)!;
    const face = contrast(token('--group-coin-bg')!, tier);
    const ring = contrast(token('--group-coin-fg')!, tier);
    expect(Math.max(face, ring)).toBeGreaterThanOrEqual(3);
  });

  it('--group-ring on white is at least 3:1', () => {
    const ring = token('--group-ring');
    expect(ring).toBeDefined();
    expect(contrast(ring!, '#ffffff')).toBeGreaterThanOrEqual(3);
  });

  it('.pin-group puts --group-ring in a 1.5px box-shadow outside the white border, before the drop shadow', () => {
    const shadow = decl(ruleBody(mapCss, '.pin-group'), 'box-shadow');
    expect(shadow).toBeDefined();
    expect(shadow).toMatch(/^0 0 0 1\.5px var\(--group-ring\)\s*,/);
    expect(shadow!.split(',').length).toBeGreaterThanOrEqual(2);
  });

  it('.pin-group keeps its white border', () => {
    expect(decl(ruleBody(mapCss, '.pin-group'), 'border')).toMatch(/#fff/i);
  });

  it('the badge ring uses --group-coin-fg and no longer white', () => {
    const body = ruleBody(mapCss, '.pin-group--cheapest::after');
    const shadow = decl(body, 'box-shadow');
    expect(shadow).toBeDefined();
    expect(shadow).toMatch(/0 0 0 1\.5px var\(--group-coin-fg\)/);
    expect(shadow).not.toMatch(/#fff/i);
  });

  describe('lowest price inside the group', () => {
    const px = (v: string | undefined): number => Number.parseFloat(v ?? 'NaN');
    const sizeOf = (body: string): number => px(/font\s*:\s*[\w\s]*?(\d+(?:\.\d+)?)px/.exec(body)?.[1] ?? decl(body, 'font-size'));

    it('.pin-group__price is at least 11px and smaller than the number and the price pin', () => {
      const price = sizeOf(ruleBody(mapCss, '.pin-group__price'));
      expect(price).toBeGreaterThanOrEqual(11);
      expect(price).toBeLessThan(sizeOf(ruleBody(mapCss, '.pin-group__count')));
      expect(sizeOf(ruleBody(mapCss, '.pin-group__count'))).toBeGreaterThanOrEqual(14);
      expect(price).toBeLessThan(sizeOf(ruleBody(mapCss, '.price-pin')));
      expect(sizeOf(ruleBody(mapCss, '.price-pin'))).toBe(14);
    });

    it('.pin-group__price sets no colour and no opacity, so the tier contrast covers it', () => {
      const body = ruleBody(mapCss, '.pin-group__price');
      expect(body).not.toBe('');
      expect(decl(body, 'color')).toBeUndefined();
      expect(decl(body, 'opacity')).toBeUndefined();
    });

    it('.pin-group__price uses tabular numbers', () => {
      expect(decl(ruleBody(mapCss, '.pin-group__price'), 'font-variant-numeric')).toBe('tabular-nums');
    });

    it('.pin-group stacks number and price in a column', () => {
      expect(decl(ruleBody(mapCss, '.pin-group'), 'flex-direction')).toBe('column');
    });

    it('the badge sits at -10px from the top and the right', () => {
      const body = ruleBody(mapCss, '.pin-group--cheapest::after');
      expect(decl(body, 'top')).toBe('-10px');
      expect(decl(body, 'right')).toBe('-10px');
    });

    it.each(tiers)('the small price on a tier %i group is at least 4.5:1', (n) => {
      expect(contrast(token(`--tier-${n}-fg`)!, token(`--tier-${n}-bg`)!)).toBeGreaterThanOrEqual(4.5);
    });
  });
});
