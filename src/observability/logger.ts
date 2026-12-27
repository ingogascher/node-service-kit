/**
 * Log lines after the log contract `log-entry.v1`: one line of JSON per entry, with the origin of the service and,
 * within a trace, its ids. What the contract forbids is left out and counted, what is too long is cut and named.
 */
import { context, isSpanContextValid, trace } from '@opentelemetry/api';
import { format } from 'node:util';
import { pino, type DestinationStream, type LogFn, type Logger } from 'pino';
import { pathWithoutQuery } from './path.js';

type Fields = Record<string, unknown>;

/** pino's levels as those of the contract. */
const SEVERITIES = new Map<number, [string, number]>([
  [10, ['TRACE', 1]],
  [20, ['DEBUG', 5]],
  [30, ['INFO', 9]],
  [40, ['WARN', 13]],
  [50, ['ERROR', 17]],
  [60, ['FATAL', 21]],
]);
const METHODS = new Set('GET HEAD POST PUT PATCH DELETE OPTIONS CONNECT TRACE'.split(' '));
const EVENT_NAME = /^(?=.{1,128}$)[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/;
const ATTRIBUTE_NAME = /^(?=.{1,128}$)[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)*$/;
const LONGEST: Record<string, number> = {
  'exception.type': 512,
  'exception.message': 16_384,
  'exception.stacktrace': 65_536,
  'url.path': 2_048,
};
const LONGEST_MESSAGE = 16_384;
/** Two of the 64 attributes of the contract stay free for the notes. */
const MOST_ATTRIBUTES = 62;

/** The pino logger of a service, on stdout unless told otherwise. Throws when the origin of the service is missing. */
export function createLogger(
  environment: NodeJS.ProcessEnv,
  destination: DestinationStream = pino.destination({ sync: true }),
): Logger {
  const origin = originOf(environment);
  return pino(
    {
      messageKey: 'message',
      base: null,
      timestamp: () => `,"timestamp":"${new Date().toISOString()}"`,
      hooks: { logMethod: writeAllowed },
      formatters: {
        level: (_label, level) => {
          const [text, number] = SEVERITIES.get(level) ?? ['INFO', 9];
          return { severity_text: text, severity_number: number };
        },
        log: (entry) => ({ ...origin, ...traceFields(), ...contractFields(entry) }),
      },
    },
    destination,
  );
}

/** Name, version and environment of the service, from the variables every OpenTelemetry SDK reads. */
function originOf(environment: NodeJS.ProcessEnv): Fields {
  const resource = new Map(
    (environment.OTEL_RESOURCE_ATTRIBUTES ?? '').split(',').map((pair): [string, string] => {
      const [name = '', value = ''] = pair.split('=', 2);
      return [name.trim(), decodeURIComponent(value.trim())];
    }),
  );
  const required = (name: string, value: string | undefined, rule: RegExp): string => {
    if (value === undefined || !rule.test(value)) {
      throw new Error(`${name} is missing or not allowed by the log contract`);
    }
    return value;
  };
  const attribute = (name: string, rule: RegExp): string =>
    required(`${name} in OTEL_RESOURCE_ATTRIBUTES`, resource.get(name), rule);
  return {
    'service.name': required(
      'OTEL_SERVICE_NAME',
      environment.OTEL_SERVICE_NAME,
      /^[a-z][a-z0-9-]{0,62}$/,
    ),
    'service.version': attribute('service.version', /^.{1,64}$/),
    'deployment.environment.name': attribute(
      'deployment.environment.name',
      /^(dev|test|staging|prod)$/,
    ),
  };
}

/** Brings the arguments of a log call into one form: the fields, then a message that is neither empty nor too long. */
function writeAllowed(this: Logger, args: unknown[], method: LogFn): void {
  const [first, ...others] = args;
  const isText = typeof first === 'string';
  const fields = first instanceof Error ? { err: first } : isText ? {} : (first as Fields);
  const [text, ...values] = isText ? args : others;
  const fallback = first instanceof Error ? first.message : '';
  const message = format(text ?? fallback, ...values) || '(empty)';
  const cut = message.length > LONGEST_MESSAGE ? { 'log.truncated': 'message' } : {};
  method.call(this, { ...fields, ...cut }, '%s', message.slice(0, LONGEST_MESSAGE));
}

/** The span the entry is written in, if any. */
function traceFields(): Fields {
  const span = trace.getSpan(context.active())?.spanContext();
  if (span === undefined || !isSpanContextValid(span)) {
    return {};
  }
  return {
    trace_id: span.traceId,
    span_id: span.spanId,
    trace_flags: span.traceFlags.toString(16).padStart(2, '0'),
  };
}

/** The fields of an entry as the contract wants them; `req`, `res` and `err` are the names Fastify uses. */
function contractFields({ req, res, err, 'event.name': event, ...rest }: Fields): Fields {
  const fields: Fields = {
    ...requestFields(req),
    ...responseFields(res),
    ...exceptionFields(err),
    ...(EVENT_NAME.test(String(event)) ? { 'event.name': event } : {}),
  };
  const truncated = 'log.truncated' in rest ? ['message', ...cutLong(fields)] : cutLong(fields);
  const attributes = attributesOf(rest);
  const given = [event, err, ...Object.values(rest)].filter((value) => value !== undefined).length;
  const kept = Object.keys(attributes).length;
  const used = [fields['event.name'], fields['exception.type']].filter(Boolean).length;
  return { ...fields, ...withNotes(attributes, truncated, given - kept - used) };
}

/** Cuts what is too long and names the fields. */
function cutLong(fields: Fields): string[] {
  const truncated: string[] = [];
  for (const [name, longest] of Object.entries(LONGEST)) {
    const value = fields[name];
    if (typeof value === 'string' && value.length > longest) {
      fields[name] = value.slice(0, longest);
      truncated.push(name);
    }
  }
  return truncated;
}

/** The own fields of a service, names in snake case, without what the contract does not allow. */
function attributesOf(rest: Fields): Fields {
  return Object.fromEntries(
    Object.entries(rest)
      .map(([key, value]): [string, unknown] => [
        key.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase(),
        value,
      ])
      .filter(([name, value]) => ATTRIBUTE_NAME.test(name) && isPlain(value)),
  );
}

/** The attributes with what was cut and how much was left out; nothing at all when there is nothing to say. */
function withNotes(attributes: Fields, truncated: string[], dropped: number): Fields {
  const allowed = Object.entries(attributes).slice(0, MOST_ATTRIBUTES);
  const missing = dropped + Object.keys(attributes).length - allowed.length;
  const noted: Fields = {
    ...Object.fromEntries(allowed),
    ...(truncated.length > 0 ? { 'log.truncated': truncated.join(',') } : {}),
    ...(missing > 0 ? { 'log.dropped_attributes': missing } : {}),
  };
  return Object.keys(noted).length > 0 ? { attributes: noted } : {};
}

function requestFields(request: unknown): Fields {
  const { method, url } = (request ?? {}) as { method?: unknown; url?: unknown };
  const path = typeof url === 'string' ? pathWithoutQuery(url) : '';
  return {
    ...(typeof method === 'string'
      ? { 'http.request.method': METHODS.has(method) ? method : '_OTHER' }
      : {}),
    ...(path.startsWith('/') ? { 'url.path': path } : {}),
  };
}

function responseFields(response: unknown): Fields {
  const { statusCode } = (response ?? {}) as { statusCode?: unknown };
  return typeof statusCode === 'number' ? { 'http.response.status_code': statusCode } : {};
}

/** Type, message and stack of an error with everything that caused it. */
function exceptionFields(error: unknown): Fields {
  if (!(error instanceof Error)) {
    return {};
  }
  const { type, message, stack } = pino.stdSerializers.err(error);
  return { 'exception.type': type, 'exception.message': message, 'exception.stacktrace': stack };
}

function isPlain(value: unknown): boolean {
  return typeof value === 'string' || typeof value === 'boolean' || Number.isFinite(value);
}
