// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const SRC = dirname(fileURLToPath(import.meta.url));

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    return statSync(full).isDirectory() ? walk(full) : [full];
  });
}

// Non-test TypeScript sources under src (not src/test), as paths relative to src with '/' separators.
const FILES = walk(SRC)
  .filter((f) => /\.ts$/.test(f) && !/\.test\.ts$/.test(f) && !/\.d\.ts$/.test(f))
  .map((f) => relative(SRC, f).split(sep).join('/'))
  .filter((f) => !f.startsWith('test/'));

const ALLOWED = new Set([
  'data/areas.ts',
  'data/islands.ts',
  'data/areaIndex.ts',
  'domain/time.ts',
  'state/stationCache.ts',
  'state/initialArea.ts',
]);

function code(rel: string): string {
  return readFileSync(join(SRC, rel), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .split('\n')
    .filter((l) => !/^\s*\/\//.test(l))
    .join('\n');
}

describe('architecture: Tenerife-specific code', () => {
  it('finds source files to check', () => {
    expect(FILES).toContain('main.ts');
    expect(FILES).toContain('data/areas.ts');
  });

  it('Tenerife or CANARY_TZ appears only in the area tables and the migration', () => {
    const bad = FILES.filter((f) => !ALLOWED.has(f) && /tenerife|CANARY_TZ/i.test(code(f)));
    expect(bad).toEqual([]);
  });
});
