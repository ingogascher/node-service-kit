import { readFileSync } from 'node:fs';
import { Ajv2020 } from 'ajv/dist/2020.js';
import ajvFormats from 'ajv-formats';
import { expect } from 'vitest';
import { createLogger } from '../../src/observability/index.js';

/** The variables of a service that logs and traces. */
export const ENVIRONMENT = {
  OTEL_SERVICE_NAME: 'notes-service',
  OTEL_RESOURCE_ATTRIBUTES: 'service.version=1.2.3,deployment.environment.name=test',
};

type Line = Record<string, unknown>;

/** A copy of the log contract of the template; the services check against their own. */
const contract = JSON.parse(
  readFileSync(new URL('log-entry.v1.schema.json', import.meta.url), 'utf8'),
) as object;
const ajv = new Ajv2020({ strict: false, allErrors: true });
ajvFormats.default(ajv);
const fulfilsContract = ajv.compile(contract);

/** A logger and the lines it has written; every line must fulfil the log contract. */
export function recordingLogger() {
  const lines: Line[] = [];
  const write = (text: string) => {
    const line = JSON.parse(text) as Line;
    lines.push(line);
    expect(fulfilsContract(line) ? [] : fulfilsContract.errors, text).toEqual([]);
  };
  return { log: createLogger(ENVIRONMENT, { write }), lines };
}
