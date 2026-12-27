/** The address breaks the rules of the fetcher; nothing was asked. */
export class AddressRefused extends Error {
  public override readonly name = 'AddressRefused';
}

/**
 * Why a fetch brought nothing:
 * `status` the source answered with another status (`status`), `throttled` it answered 429, `paused` nothing was asked
 * because of an earlier 429 (both with `retryAfterSeconds`), `redirect` too many redirects or one that breaks the rules,
 * `private-address` the name leads to an address that is not public, `too-large` more bytes than allowed, `timeout` the
 * time ran out, `connection` no complete answer.
 */
export type FetchFailure =
  | 'status'
  | 'throttled'
  | 'paused'
  | 'redirect'
  | 'private-address'
  | 'too-large'
  | 'timeout'
  | 'connection';

interface FetchFailedDetails {
  readonly status?: number;
  readonly retryAfterSeconds?: number;
  readonly cause?: unknown;
}

/** A fetch brought nothing; `reason` says why. */
export class FetchFailed extends Error {
  public override readonly name = 'FetchFailed';
  public readonly status: number | undefined;
  public readonly retryAfterSeconds: number | undefined;

  public constructor(
    public readonly reason: FetchFailure,
    details: FetchFailedDetails = {},
  ) {
    super(
      details.status === undefined
        ? `fetch failed: ${reason}`
        : `fetch failed: ${reason} ${details.status}`,
      { cause: details.cause },
    );
    this.status = details.status;
    this.retryAfterSeconds = details.retryAfterSeconds;
  }
}
