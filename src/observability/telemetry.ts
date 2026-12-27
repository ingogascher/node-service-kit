/**
 * The traces of a service: a span for every request that comes in or goes out over `node:http`, and those of Fastify.
 * Name, version, environment and the collector come from the OTEL_* variables. No span carries the query of a request
 * that comes in: it may hold personal data.
 */
import { createRequire, syncBuiltinESMExports } from 'node:module';
import { FastifyOtelInstrumentation } from '@fastify/otel';
import { HttpInstrumentation } from '@opentelemetry/instrumentation-http';
import { NodeSDK, type NodeSDKConfiguration } from '@opentelemetry/sdk-node';
import { pathWithoutQuery } from './path.js';

/** Starts the traces; call it before the app is built. */
export function startTelemetry(overrides: Partial<NodeSDKConfiguration> = {}): NodeSDK {
  const sdk = new NodeSDK({
    instrumentations: [
      // An attribute without a value is never recorded: the span starts without the query.
      new HttpInstrumentation({ startIncomingSpanHook: () => ({ 'url.query': undefined }) }),
      new FastifyOtelInstrumentation({
        registerOnInitialization: true,
        requestHook: (span, request) =>
          span.setAttribute('url.path', pathWithoutQuery(request.url)),
      }),
    ],
    ...overrides,
  });
  sdk.start();
  // The instrumentation hooks into `require` alone; this way `import` gets the instrumented functions too, whenever it ran.
  const require = createRequire(import.meta.url);
  require('node:http');
  require('node:https');
  syncBuiltinESMExports();
  return sdk;
}
