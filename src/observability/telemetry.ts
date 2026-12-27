import type { NodeSDK, NodeSDKConfiguration } from '@opentelemetry/sdk-node';

/** Starts the traces of a service; call it before anything loads `node:http`. */
export function startTelemetry(_overrides: Partial<NodeSDKConfiguration> = {}): NodeSDK {
  void _overrides;
  throw new Error('not implemented');
}
