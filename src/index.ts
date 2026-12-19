import { readFileSync } from 'node:fs';

interface Manifest {
  version: string;
}

// package.json liegt von src/ und von dist/ aus eine Ebene höher.
const manifest = JSON.parse(
  readFileSync(new URL('../package.json', import.meta.url), 'utf8'),
) as Manifest;

/** Die Version des Pakets, aus package.json. */
export const version: string = manifest.version;
