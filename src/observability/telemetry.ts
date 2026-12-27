/**
 * The traces of a service: a span for every request that comes in or goes out over `node:http`, and those of Fastify.
 * Name, version, environment and the collector come from the OTEL_* variables. No span carries the query of a request
 * that comes in, nor the address and the browser of who sent it.
 */
import { createRequire, syncBuiltinESMExports } from 'node:module';
import { FastifyOtelInstrumentation } from '@fastify/otel';
import { HttpInstrumentation } from '@opentelemetry/instrumentation-http';
import { NodeSDK, type NodeSDKConfiguration } from '@opentelemetry/sdk-node';
import { pathWithoutQuery } from './path.js';

/** An attribute without a value is never recorded. */
const PERSONAL = {
  'url.query': undefined,
  'client.address': undefined,
  'network.peer.address': undefined,
  'user_agent.original': undefined,
};

/** Starts the traces; call it before the app is built. */
export function startTelemetry(overrides: Partial<NodeSDKConfiguration> = {}): NodeSDK {
  const sdk = new NodeSDK({
    instrumentations: [
      new HttpInstrumentation({ startIncomingSpanHook: () => PERSONAL }),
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
