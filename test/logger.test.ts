import { Writable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { createLogger } from '../src/observability/index.js';

const ENVIRONMENT = {
  OTEL_SERVICE_NAME: 'notes-service',
  OTEL_RESOURCE_ATTRIBUTES: 'service.version=1.2.3,deployment.environment.name=test',
};

type Line = Record<string, unknown>;

/** A logger and the lines it has written. */
function recordingLogger() {
  const lines: Line[] = [];
  const destination = new Writable({
    write: (chunk: Buffer, _encoding, done) => {
      lines.push(JSON.parse(chunk.toString()) as Line);
      done();
    },
  });
  return { log: createLogger(ENVIRONMENT, destination), lines };
}

describe('005 TC-023 lines after the log contract', () => {
  it('005 TC-023 a message with an own field', () => {
    // given
    const { log, lines } = recordingLogger();

    // when
    log.warn({ 'event.name': 'note.lost', noteCount: 3 }, 'a note is lost');

    // then
    expect(lines).toEqual([
      {
        timestamp: expect.stringMatching(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/) as string,
        severity_text: 'WARN',
        severity_number: 13,
        message: 'a note is lost',
        'service.name': 'notes-service',
        'service.version': '1.2.3',
        'deployment.environment.name': 'test',
        'event.name': 'note.lost',
        attributes: { note_count: 3 },
      },
    ]);
  });

  it('005 TC-023 an exception: its type, message and stack', () => {
    // given
    const { log, lines } = recordingLogger();

    // when
    log.error(new TypeError('no such note'), 'failed');

    // then
    expect(lines[0]).toMatchObject({
      message: 'failed',
      'exception.type': 'TypeError',
      'exception.message': 'no such note',
      'exception.stacktrace': expect.stringContaining('logger.test') as string,
    });
  });

  it('005 TC-023 a request with parameters: the path without them', () => {
    // given
    const { log, lines } = recordingLogger();

    // when
    log.info(
      { req: { method: 'GET', url: '/notes?name=anna' }, res: { statusCode: 200 } },
      'answered',
    );

    // then
    expect(lines[0]).toMatchObject({
      'http.request.method': 'GET',
      'url.path': '/notes',
      'http.response.status_code': 200,
    });
    expect(JSON.stringify(lines)).not.toContain('anna');
  });

  it('005 TC-023 what the contract does not allow: left out and counted', () => {
    // given
    const { log, lines } = recordingLogger();

    // when
    log.info(
      {
        'event.name': 'NoEvent',
        nested: { a: 1 },
        über: 1,
        req: { method: 'BREW', url: 'x' },
        res: {},
        err: 'x',
      },
      '',
    );

    // then
    expect(lines[0]).toMatchObject({
      message: '(empty)',
      'http.request.method': '_OTHER',
      attributes: { 'log.dropped_attributes': 4 },
    });
    expect(lines[0]).not.toHaveProperty(['event.name']);
    expect(lines[0]).not.toHaveProperty(['url.path']);
  });

  it('005 TC-023 a message of 20,000 characters: cut, the line names the field', () => {
    // given
    const { log, lines } = recordingLogger();

    // when
    log.info('x'.repeat(20_000));

    // then
    expect((lines[0]?.message as string).length).toBe(16_384);
    expect(lines[0]).toMatchObject({ attributes: { 'log.truncated': 'message' } });
  });

  it('005 TC-023 a path of 3,000 characters: cut, the line names the field', () => {
    // given
    const { log, lines } = recordingLogger();

    // when
    log.info({ req: { method: 'GET', url: `/${'x'.repeat(2_999)}` } }, 'answered');

    // then
    expect((lines[0]?.['url.path'] as string).length).toBe(2_048);
    expect(lines[0]).toMatchObject({ attributes: { 'log.truncated': 'url.path' } });
  });

  it.each([
    ['OTEL_SERVICE_NAME', { ...ENVIRONMENT, OTEL_SERVICE_NAME: undefined }],
    [
      'deployment.environment.name',
      { ...ENVIRONMENT, OTEL_RESOURCE_ATTRIBUTES: 'service.version=1.2.3' },
    ],
    [
      'service.version',
      { ...ENVIRONMENT, OTEL_RESOURCE_ATTRIBUTES: 'deployment.environment.name=test' },
    ],
    ['OTEL_SERVICE_NAME', {}],
  ])('005 TC-023 %s missing: the service does not start', (missing, environment) => {
    // given an environment without the setting

    // when
    const creating = () => createLogger(environment);

    // then
    expect(creating).toThrow(missing);
  });
});
