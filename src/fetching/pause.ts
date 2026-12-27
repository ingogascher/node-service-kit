const DEFAULT_SECONDS = 60;
/** Longer than any source means it; a slip in the header must not silence the service for good. */
const LONGEST_SECONDS = 24 * 60 * 60;

/** The time in which a source that has throttled is left alone. */
export class Pause {
  private until = 0;

  /** Begins, or extends, the pause the source asks for in `Retry-After`; a minute without it, a day at most. */
  public begin(retryAfter = ''): void {
    const seconds = Math.min(secondsIn(retryAfter.trim()), LONGEST_SECONDS);
    this.until = Math.max(this.until, Date.now() + seconds * 1000);
  }

  /** What is left of the pause, in whole seconds; 0 without one. */
  public secondsLeft(): number {
    return Math.max(0, Math.ceil((this.until - Date.now()) / 1000));
  }
}

/** The header is a number of seconds or a time (RFC 9110); anything else counts as missing. */
function secondsIn(retryAfter: string): number {
  if (/^\d+$/.test(retryAfter)) {
    return Number(retryAfter);
  }
  const time = retryAfter.endsWith('GMT') ? Date.parse(retryAfter) : Number.NaN;
  return Number.isNaN(time) ? DEFAULT_SECONDS : Math.max(0, (time - Date.now()) / 1000);
}
