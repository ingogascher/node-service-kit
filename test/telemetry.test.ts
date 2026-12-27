import type { IncomingHttpHeaders } from 'node:http';
import type { NodeSDK, NodeSDKConfiguration } from '@opentelemetry/sdk-node';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { startTelemetry } from '../src/observability/index.js';
import { recordingLogger } from './support/service.js';

type SpanProcessor = NonNullable<NodeSDKConfiguration['spanProcessors']>[number];
type EndedSpan = Parameters<SpanProcessor['onEnd']>[0];

const ended: EndedSpan[] = [];
const inMemory: SpanProcessor = {
  onStart: () => undefined,
  onEnd: (span) => ended.push(span),
  forceFlush: () => Promise.resolve(),
  shutdown: () => Promise.resolve(),
};
const TRACE_ID = '0af7651916cd43dd8448eb211c80319c';

let sdk: NodeSDK;

beforeAll(() => {
  vi.stubEnv('OTEL_METRICS_EXPORTER', 'none');
  sdk = startTelemetry({ spanProcessors: [inMemory] });
});
afterAll(() => sdk.shutdown());

describe('005 TC-024 the trace of a request that fetches', () => {
  it('005 TC-024 request and fetch in one trace, without the parameters; the source learns nothing of it', async () => {
    // given: loaded after the start of the traces, as a service does
    const { default: fastify } = await import('fastify');
    const { address, sourceAnswering } = await import('./support/source.js');
    let received: IncomingHttpHeaders = {};
    const { fetcher } = await sourceAnswering((request, response) => {
      received = request.headers;
      response.end('a file');
    });
    const { log, lines } = recordingLogger();
    const app = fastify();
    app.get('/notes', async () => {
      log.info('a note is read');
      return (await fetcher.fetch(address('/picture'))).toString();
    });
    const own = await app.listen({ port: 0, host: '127.0.0.1' });

    // when
    const answer = await fetch(`${own}/notes?name=anna`, {
      headers: {
        traceparent: `00-${TRACE_ID}-b7ad6b7169203331-01`,
        'x-forwarded-for': '203.0.113.7',
        'user-agent': 'phone-of-anna',
      },
    });
    const text = await answer.text();
    await app.close();

    // then
    expect(text).toBe('a file');
    const spans = ended.filter((span) => span.spanContext().traceId === TRACE_ID);
    const texts = spans.flatMap((span) => [
      span.name,
      ...Object.values(span.attributes).map(String),
    ]);
    expect(texts).toContain('/notes');
    expect(texts.some((value) => value.includes('images.example'))).toBe(true);
    expect(texts.filter((value) => /anna|203\.0\.113\.7/.test(value))).toEqual([]);
    expect(spans.flatMap((span) => Object.keys(span.attributes))).not.toContain('client.address');
    expect(lines[0]).toMatchObject({ trace_id: TRACE_ID, trace_flags: '01' });
    expect(received).not.toHaveProperty('traceparent');
    expect(received['user-agent']).toBe('example/1.0 (https://example.org)');
  });
});
