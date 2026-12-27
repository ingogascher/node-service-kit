const DEFAULT_SECONDS = 60;

/** The time in which a source that has throttled is left alone. */
export class Pause {
  private until = 0;

  /** Begins, or extends, the pause the source asks for in `Retry-After`: seconds or a time; a minute without it. */
  public begin(retryAfter: string | undefined): void {
    const seconds = Number(retryAfter?.trim() || Number.NaN);
    const end = seconds >= 0 ? Date.now() + seconds * 1000 : Date.parse(retryAfter ?? '');
    this.until = Math.max(
      this.until,
      Number.isNaN(end) ? Date.now() + DEFAULT_SECONDS * 1000 : end,
    );
  }

  /** What is left of the pause, in whole seconds; 0 without one. */
  public secondsLeft(): number {
    return Math.max(0, Math.ceil((this.until - Date.now()) / 1000));
  }
}
