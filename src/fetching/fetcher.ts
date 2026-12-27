/** Fetches files from a few known hosts without ever reaching into the own network (`node-service-kit/fetching`). */
import type { Duplex } from 'node:stream';

export interface FetchOptions {
  /** The hosts that may be asked, by their exact name; always over https on its own port. */
  readonly hosts: readonly string[];
  /** Name, version and contact for the source. */
  readonly userAgent: string;
  readonly maxBytes: number;
  /** For the whole fetch with its redirects, from the moment it leaves the queue. */
  readonly timeoutMs: number;
  readonly maxRedirects: number;
  readonly maxConcurrent: number;
}

/** The way into the network; only tests replace it. Every check of the fetcher stays in force. */
export interface Network {
  /** Every address of a name. */
  resolve(hostname: string): Promise<readonly string[]>;
  /** An encrypted connection to exactly this address. */
  connect(address: string, hostname: string): Duplex;
}

export class Fetcher {
  public constructor(_options: FetchOptions, _network?: Network) {
    void [_options, _network];
  }

  /** The bytes behind the address; rejects with AddressRefused or FetchFailed. */
  public fetch(_address: string): Promise<Buffer> {
    void _address;
    return Promise.reject(new Error('not implemented'));
  }
}
