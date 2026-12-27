/**
 * A source to fetch from: only the name resolution and the connection are replaced (Network), every check of the
 * fetcher stays. Each host is a plain HTTP server on this machine; the fetcher believes it has reached a public address.
 */
import {
  createServer,
  type IncomingMessage,
  type RequestListener,
  type Server,
  type ServerResponse,
} from 'node:http';
import { connect, type AddressInfo } from 'node:net';
import { onTestFinished } from 'vitest';
import { Fetcher, type FetchOptions, type Network } from '../../src/fetching/index.js';

export const HOST = 'images.example';
export const OTHER_HOST = 'other.example';
export const FOREIGN_HOST = 'foreign.example';
export const PUBLIC_ADDRESS = '93.184.215.14';
/** A public address nobody answers at. */
export const UNREACHABLE_ADDRESS = '93.184.215.99';

export const OPTIONS: FetchOptions = {
  hosts: [HOST, OTHER_HOST],
  userAgent: 'example/1.0 (https://example.org)',
  maxBytes: 1_000_000,
  timeoutMs: 2_000,
  maxRedirects: 3,
  maxConcurrent: 2,
};

export type Answer = (request: IncomingMessage, response: ServerResponse) => void;

export interface Source {
  readonly fetcher: Fetcher;
  /** Every request that arrived, as host and path. */
  readonly requests: string[];
  /** Every address a connection was opened to. */
  readonly connections: string[];
}

interface SourceOptions {
  readonly options?: Partial<FetchOptions>;
  /** The addresses of a name; a public one unless told otherwise. */
  readonly resolve?: Network['resolve'];
}

/** Starts a source that answers every host with [answer], and a fetcher for it. */
export async function sourceAnswering(
  answer: Answer,
  { options, resolve }: SourceOptions = {},
): Promise<Source> {
  const requests: string[] = [];
  const connections: string[] = [];
  const port = await listen((request, response) => {
    requests.push(`${request.headers.host ?? ''}${request.url ?? ''}`);
    answer(request, response);
  });
  const network: Network = {
    resolve: resolve ?? (() => Promise.resolve([PUBLIC_ADDRESS])),
    connect: (address) => {
      connections.push(address);
      return address === UNREACHABLE_ADDRESS
        ? connect(port, '127.0.0.99')
        : connect(port, '127.0.0.1');
    },
  };
  return { fetcher: new Fetcher({ ...OPTIONS, ...options }, network), requests, connections };
}

async function listen(listener: RequestListener): Promise<number> {
  const server = createServer(listener);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  onTestFinished(() => close(server));
  return (server.address() as AddressInfo).port;
}

function close(server: Server): Promise<void> {
  return new Promise((resolve) => {
    server.close(() => resolve());
    server.closeAllConnections();
  });
}

/** Answers with a redirect. */
export function redirectTo(response: ServerResponse, address: string): void {
  response.writeHead(302, { location: address }).end();
}

export const address = (path: string, host: string = HOST): string => `https://${host}${path}`;
