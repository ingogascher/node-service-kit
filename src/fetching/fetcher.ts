/** Fetches files from a few known hosts without ever reaching into the own network (`node-service-kit/fetching`). */
import type { IncomingMessage } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { requireLimits } from '../limits.js';
import { AddressRefused, FetchFailed } from './errors.js';
import { HTTPS_PORT, internet, type Network } from './network.js';
import { Pause } from './pause.js';
import { isPublicAddress } from './public-address.js';
import { Queue } from '../queue/queue.js';

export interface FetchOptions {
  /** The hosts that may be asked, by their exact name; always over https on its own port. */
  readonly hosts: readonly string[];
  /** What the source hears about who asks, for example name, version and contact; without it nothing at all. */
  readonly userAgent?: string | undefined;
  readonly maxBytes: number;
  /** For the whole fetch with its redirects, from the moment it leaves the queue. */
  readonly timeoutMs: number;
  readonly maxRedirects: number;
  readonly maxConcurrent: number;
}

const OK = 200;
const TOO_MANY_REQUESTS = 429;
const REDIRECTS = new Set([301, 302, 303, 307, 308]);
/** What the instrumentation of `node:http` adds; the source does not need to know the own traces. */
const TRACE_HEADERS = ['traceparent', 'tracestate', 'baggage'];

export class Fetcher {
  private readonly queue: Queue;
  private readonly pause = new Pause();

  public constructor(
    private readonly options: FetchOptions,
    private readonly network: Network = internet,
  ) {
    const { maxBytes, timeoutMs, maxRedirects, maxConcurrent } = options;
    requireLimits({ maxBytes, timeoutMs, maxConcurrent });
    requireLimits({ maxRedirects }, 0);
    if (options.userAgent !== undefined && !/^[\x20-\x7e]+$/.test(options.userAgent)) {
      throw new TypeError('userAgent must be one line of plain characters');
    }
    this.queue = new Queue(maxConcurrent);
  }

  /** Whether the address keeps the rules, so that it could be fetched. */
  public allows(address: string): boolean {
    return this.allowed(address) !== undefined;
  }

  /** The bytes behind the address; rejects with AddressRefused or FetchFailed. */
  public async fetch(address: string): Promise<Buffer> {
    const url = this.allowed(address);
    if (url === undefined) {
      throw new AddressRefused('only https addresses of the listed hosts');
    }
    this.refuseDuringPause();
    return this.queue.run(async () => {
      const timeout = new AbortController();
      const timer = setTimeout(() => timeout.abort(), this.options.timeoutMs);
      try {
        return await this.follow(url, timeout.signal);
      } catch (error) {
        throw asFailure(error, timeout.signal);
      } finally {
        clearTimeout(timer);
      }
    });
  }

  /** The address, if it keeps the rules: https on its own port, a listed host, no credentials. */
  private allowed(address: string, base?: URL): URL | undefined {
    const url = URL.parse(address, base?.href);
    const keepsTheRules =
      url?.protocol === 'https:' &&
      url.port === '' &&
      url.username === '' &&
      url.password === '' &&
      this.options.hosts.includes(url.hostname);
    return keepsTheRules ? url : undefined;
  }

  private refuseDuringPause(): void {
    if (this.pause.secondsLeft() > 0) {
      throw this.paused();
    }
  }

  private paused(): FetchFailed {
    return new FetchFailed('paused', { retryAfterSeconds: this.pause.secondsLeft() });
  }

  private async follow(first: URL, timeout: AbortSignal): Promise<Buffer> {
    let url = first;
    for (let redirects = 0; redirects <= this.options.maxRedirects; redirects++) {
      const response = await this.ask(url, timeout);
      if (!REDIRECTS.has(response.statusCode ?? 0)) {
        return this.read(response);
      }
      response.destroy();
      const next = this.allowed(response.headers.location ?? '', url);
      if (next === undefined || response.headers.location === undefined) {
        throw new FetchFailed('redirect');
      }
      url = next;
    }
    throw new FetchFailed('redirect');
  }

  /** Asks exactly the addresses that were checked, one after the other: the name is not resolved a second time. */
  private async ask(url: URL, timeout: AbortSignal): Promise<IncomingMessage> {
    const addresses = await orAbort(this.network.resolve(url.hostname), timeout);
    if (addresses.length === 0 || !addresses.every(isPublicAddress)) {
      throw new FetchFailed('private-address');
    }
    this.refuseDuringPause();
    let failure: unknown;
    for (const address of addresses) {
      try {
        return await this.askAddress(url, address, timeout);
      } catch (error) {
        failure = error;
      }
    }
    throw failure;
  }

  private askAddress(url: URL, address: string, timeout: AbortSignal): Promise<IncomingMessage> {
    const { userAgent } = this.options;
    return new Promise((resolve, reject) => {
      const request = httpsRequest(url, {
        // Without an agent: with one, Node ignores this connection and resolves the name again.
        createConnection: () => this.network.connect(address, url.hostname),
        // Node knows the port of https only from an agent and would name port 80 to the source.
        defaultPort: HTTPS_PORT,
        headers: {
          accept: '*/*',
          ...(userAgent === undefined ? {} : { 'user-agent': userAgent }),
        },
        signal: timeout,
      });
      for (const header of TRACE_HEADERS) {
        request.removeHeader(header);
      }
      // An answer that changes the protocol ends the request without a response and without an error.
      const closed = () => reject(new Error('closed without a response'));
      request.on('response', resolve).on('error', reject).on('close', closed).end();
    });
  }

  private async read(response: IncomingMessage): Promise<Buffer> {
    const { statusCode: status = 0, headers } = response;
    if (status === OK) {
      return this.readBody(response);
    }
    response.destroy();
    if (status !== TOO_MANY_REQUESTS) {
      throw new FetchFailed('status', { status });
    }
    this.pause.begin(headers['retry-after']);
    this.queue.refuseWaiting(() => this.paused());
    throw new FetchFailed('throttled', { status, retryAfterSeconds: this.pause.secondsLeft() });
  }

  /** The body; leaving the loop early ends the connection. */
  private async readBody(response: IncomingMessage): Promise<Buffer> {
    const { maxBytes } = this.options;
    if (Number(response.headers['content-length']) > maxBytes) {
      response.destroy();
      throw new FetchFailed('too-large');
    }
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of response as AsyncIterable<Buffer>) {
      size += chunk.length;
      if (size > maxBytes) {
        throw new FetchFailed('too-large');
      }
      chunks.push(chunk);
    }
    return Buffer.concat(chunks);
  }
}

/** A failure as the caller knows it: whatever ends the fetch after its time is the time limit. */
function asFailure(error: unknown, timeout: AbortSignal): FetchFailed {
  if (error instanceof FetchFailed) {
    return error;
  }
  return new FetchFailed(timeout.aborted ? 'timeout' : 'connection', { cause: error });
}

/** Waits for the promise, but not beyond the signal: resolving a name cannot be aborted. */
async function orAbort<Result>(promise: Promise<Result>, signal: AbortSignal): Promise<Result> {
  let abort: () => void = () => undefined;
  const aborted = new Promise<never>((_resolve, reject) => {
    abort = () => reject(new Error('aborted'));
    signal.addEventListener('abort', abort, { once: true });
  });
  try {
    return await Promise.race([promise, aborted]);
  } finally {
    signal.removeEventListener('abort', abort);
  }
}
