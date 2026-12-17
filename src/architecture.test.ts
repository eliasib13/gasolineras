// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const SRC = dirname(fileURLToPath(import.meta.url));

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    return statSync(full).isDirectory() ? walk(full) : [full];
  });
}

// Non-test TypeScript sources, as paths relative to src with '/' separators.
const FILES = walk(SRC)
  .filter((f) => /\.ts$/.test(f) && !/\.test\.ts$/.test(f) && !/\.d\.ts$/.test(f))
  .map((f) => relative(SRC, f).split(sep).join('/'));

function code(rel: string): string {
  return readFileSync(join(SRC, rel), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .split('\n')
    .filter((l) => !/^\s*\/\//.test(l))
    .join('\n');
}

// Relative module specifiers resolved to a path under src ('' stripped extension).
function localImports(rel: string): string[] {
  const text = code(rel);
  const specs = [
    ...text.matchAll(/\bfrom\s+['"]([^'"]+)['"]/g),
    ...text.matchAll(/\bimport\s+['"]([^'"]+)['"]/g),
    ...text.matchAll(/\bimport\(\s*['"]([^'"]+)['"]\s*\)/g),
  ].map((m) => m[1]!);
  return specs
    .filter((s) => s.startsWith('.'))
    .map((s) => relative(SRC, resolve(join(SRC, dirname(rel)), s)).split(sep).join('/'));
}

const layer = (p: string): string => (p.includes('/') ? p.split('/')[0]! : p.replace(/\.ts$/, ''));

function violations(pred: (file: string, target: string) => boolean): string[] {
  return FILES.flatMap((f) => localImports(f).filter((t) => pred(f, t)).map((t) => `${f} -> ${t}`));
}

describe('architecture', () => {
  it('finds source files to check', () => {
    expect(FILES).toContain('main.ts');
    expect(FILES).toContain('data/api.ts');
  });

  it('domain imports only domain, types and fuels', () => {
    const bad = violations((f, t) => {
      if (layer(f) !== 'domain') return false;
      const l = layer(t);
      return l !== 'domain' && l !== 'types' && l !== 'fuels';
    });
    expect(bad).toEqual([]);
  });

  it('data and state never import ui, map, geo or app', () => {
    const forbidden = new Set(['ui', 'map', 'geo', 'app']);
    const bad = violations((f, t) => ['data', 'state'].includes(layer(f)) && forbidden.has(layer(t)));
    expect(bad).toEqual([]);
  });

  it('the API host appears only in src/data/api.ts', () => {
    const bad = FILES.filter((f) => f !== 'data/api.ts' && /serviciosmin\.gob\.es/.test(code(f)));
    expect(bad).toEqual([]);
  });

  it('localStorage appears only in src/main.ts', () => {
    const bad = FILES.filter((f) => f !== 'main.ts' && /\blocalStorage\b/.test(code(f)));
    expect(bad).toEqual([]);
  });

  it('network calls appear only in src/data/api.ts', () => {
    const network = /\bfetch\(|\bXMLHttpRequest\b|\bsendBeacon\b|\bWebSocket\b|\bEventSource\b/;
    const bad = FILES.filter((f) => f !== 'data/api.ts' && network.test(code(f)));
    expect(bad).toEqual([]);
  });

  it('leaflet.markercluster appears only in src/map/pinGroups.ts', () => {
    const bad = FILES.filter((f) => f !== 'map/pinGroups.ts' && /leaflet\.markercluster/.test(code(f)));
    expect(bad).toEqual([]);
  });
});
