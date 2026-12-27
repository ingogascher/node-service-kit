import { requireLimits } from '../limits.js';

/** Runs at most a few tasks at once, the others in the order they came (`node-service-kit/queue`). */
export class Queue {
  private running = 0;
  private waiting: { start: () => void; refuse: (reason: Error) => void }[] = [];

  public constructor(private readonly maxConcurrent: number) {
    requireLimits({ maxConcurrent });
  }

  public async run<Result>(task: () => Promise<Result>): Promise<Result> {
    if (this.running >= this.maxConcurrent) {
      // The one that finishes hands over its place, so nobody who comes later can take it.
      await new Promise<void>((start, refuse) => this.waiting.push({ start, refuse }));
    } else {
      this.running += 1;
    }
    try {
      return await task();
    } finally {
      const next = this.waiting.shift();
      if (next === undefined) {
        this.running -= 1;
      } else {
        next.start();
      }
    }
  }

  /** Refuses everything that has not started yet. */
  public refuseWaiting(reason: () => Error): void {
    const refused = this.waiting;
    this.waiting = [];
    for (const { refuse } of refused) {
      refuse(reason());
    }
  }
}
