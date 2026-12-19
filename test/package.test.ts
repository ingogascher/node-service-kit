import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { version } from '../src/index.js';

it('the package imports and names the version of its package.json', () => {
  const manifest = JSON.parse(readFileSync('package.json', 'utf8')) as { version: string };
  expect(version).toBe(manifest.version);
  expect(version).toMatch(/^\d+\.\d+\.\d+$/);
});
