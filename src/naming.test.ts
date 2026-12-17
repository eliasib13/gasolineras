// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const root = process.cwd();
const read = (rel: string): string => readFileSync(resolve(root, rel), 'utf8');

describe('app name', () => {
  it('index.html title is "Gasolineras"', () => {
    const html = read('index.html');
    const match = /<title>([^<]*)<\/title>/.exec(html);
    expect(match).not.toBeNull();
    expect(match![1]).toBe('Gasolineras');
  });

  it('manifest name is "Gasolineras"', () => {
    const manifest = JSON.parse(read('public/manifest.webmanifest')) as { name: string };
    expect(manifest.name).toBe('Gasolineras');
  });

  it('manifest start_url and scope are unchanged ("./")', () => {
    const manifest = JSON.parse(read('public/manifest.webmanifest')) as {
      start_url: string;
      scope: string;
    };
    expect(manifest.start_url).toBe('./');
    expect(manifest.scope).toBe('./');
  });
});
