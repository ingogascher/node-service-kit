/**
 * Log lines after the log contract `log-entry.v1`: one line of JSON per entry, with the origin of the service and,
 * within a trace, its ids. What the contract forbids is left out and counted, what is too long is cut and named.
 */
import { context, isSpanContextValid, trace } from '@opentelemetry/api';
import { format } from 'node:util';
import {
  pino,
  type ChildLoggerOptions,
  type DestinationStream,
  type LogFn,
  type Logger,
} from 'pino';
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
const ATTRIBUTE_NAME = /^(?=.{1,128}$)[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)*$/;
/** The fields of the contract that a service may set itself, with what they may hold. */
const CONTRACT_FIELDS: Record<string, RegExp> = {
  'event.name': /^(?=.{1,128}$)[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/,
  'http.route': /^\/.{0,511}$/,
  'messaging.message.id': /^.{0,256}$/,
  'messaging.destination.name': /^.{0,256}$/,
  'service.instance.id': /^.{1,128}$/,
  'user.id': /^.{0,128}$/,
};
const LONGEST: Record<string, number> = {
  'exception.type': 512,
  'exception.message': 16_384,
  'exception.stacktrace': 65_536,
  'url.path': 2_048,
};
const LONGEST_MESSAGE = 16_384;
const LONGEST_LIST = 64;
/** Two of the 64 attributes of the contract stay free for the notes. */
const MOST_ATTRIBUTES = 62;

/** The fields of derived loggers; pino would write them as they are, past the contract. */
const derivedFields = new WeakMap<object, Fields>();

/** The pino logger of a service, on stdout unless told otherwise. Throws when the origin of the service is missing. */
export function createLogger(
  environment: NodeJS.ProcessEnv,
  destination: DestinationStream = pino.destination({ sync: true }),
): Logger {
  const origin = originOf(environment);
  const logger = pino(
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
  keepFieldsOfDerived(logger);
  return logger;
}

type Derive = (this: Logger, fields: Fields, options?: ChildLoggerOptions) => Logger;

/** The fields of a derived logger go into every entry instead of past the contract; loggers derived from it inherit this. */
function keepFieldsOfDerived(logger: Logger): void {
  const target = logger as unknown as { child: Derive };
  const { child } = target;
  target.child = function derive(fields, options) {
    const derived = child.call(this, {}, options);
    derivedFields.set(derived, { ...derivedFields.get(this), ...fields });
    return derived;
  };
}

/** Name, version and environment of the service, from the variables every OpenTelemetry SDK reads. */
function originOf(environment: NodeJS.ProcessEnv): Fields {
  const resource = resourceAttributes(environment.OTEL_RESOURCE_ATTRIBUTES ?? '');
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

/** `name=value` pairs, values percent-encoded. */
function resourceAttributes(text: string): Map<string, string> {
  try {
    return new Map(
      text.split(',').map((pair): [string, string] => {
        const [name = '', ...value] = pair.split('=');
        return [name.trim(), decodeURIComponent(value.join('=').trim())];
      }),
    );
  } catch (cause) {
    throw new Error('OTEL_RESOURCE_ATTRIBUTES cannot be read', { cause });
  }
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
  method.call(
    this,
    { ...derivedFields.get(this), ...fields, ...cut },
    '%s',
    message.slice(0, LONGEST_MESSAGE),
  );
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
function contractFields({ req, res, err, ...rest }: Fields): Fields {
  const fields: Fields = { ...requestFields(req), ...responseFields(res), ...exceptionFields(err) };
  const truncated = 'log.truncated' in rest ? ['message', ...cutLong(fields)] : cutLong(fields);
  const attributes: Fields = {};
  let dropped = err === undefined || err instanceof Error ? 0 : 1;
  for (const [key, value] of Object.entries(rest)) {
    const place = placeOf(key, value);
    if (place === undefined) {
      dropped += 1;
    } else if (place === 'contract') {
      fields[key] = value;
    } else {
      attributes[attributeName(key)] = value;
    }
  }
  return { ...fields, ...withNotes(attributes, truncated, dropped) };
}

/** Where the contract wants a field; nowhere if it does not allow it. */
function placeOf(key: string, value: unknown): 'contract' | 'attributes' | undefined {
  const rule = CONTRACT_FIELDS[key];
  if (rule !== undefined) {
    return typeof value === 'string' && rule.test(value) ? 'contract' : undefined;
  }
  return ATTRIBUTE_NAME.test(attributeName(key)) && isAllowed(value) ? 'attributes' : undefined;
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

/** Attributes have names in snake case. */
function attributeName(key: string): string {
  return key.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase();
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
  return isStatus(statusCode) ? { 'http.response.status_code': statusCode } : {};
}

/** Type, message and stack of an error with everything that caused it. */
function exceptionFields(error: unknown): Fields {
  if (!(error instanceof Error)) {
    return {};
  }
  const { type, message, stack } = pino.stdSerializers.err(error);
  return {
    'exception.type': type || 'Error',
    'exception.message': message,
    'exception.stacktrace': stack,
  };
}

function isStatus(value: unknown): boolean {
  return Number.isInteger(value) && Number(value) >= 100 && Number(value) <= 599;
}

/** A plain value or a list of them. */
function isAllowed(value: unknown): boolean {
  return Array.isArray(value)
    ? value.length <= LONGEST_LIST && value.every(isPlain)
    : isPlain(value);
}

function isPlain(value: unknown): boolean {
  return typeof value === 'string' || typeof value === 'boolean' || Number.isFinite(value);
}
