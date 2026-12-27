import { lookup } from 'node:dns/promises';
import type { Duplex } from 'node:stream';
import { connect } from 'node:tls';

export const HTTPS_PORT = 443;

/** The way into the network; only tests replace it. Every check of the fetcher stays in force. */
export interface Network {
  /** Every address of a name. */
  resolve(hostname: string): Promise<readonly string[]>;
  /** An encrypted connection to exactly this address, whose certificate must name the host. */
  connect(address: string, hostname: string): Duplex;
}

export const internet: Network = {
  resolve: async (hostname) =>
    (await lookup(hostname, { all: true })).map(({ address }) => address),
  connect: (address, hostname) => connectTo(address, HTTPS_PORT, hostname),
};

/** An encrypted connection that carries nothing before the certificate of the host is proven. */
export function connectTo(address: string, port: number, hostname: string): Duplex {
  return connect({
    host: address,
    port,
    servername: hostname,
    ALPNProtocols: ['http/1.1'],
    rejectUnauthorized: true,
  });
}
