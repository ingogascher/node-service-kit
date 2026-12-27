/** Throws when a limit is missing or no whole number from [least] on: a building block never runs without its limits. */
export function requireLimits(limits: Record<string, number>, least = 1): void {
  for (const [name, value] of Object.entries(limits)) {
    if (!Number.isSafeInteger(value) || value < least) {
      throw new RangeError(`${name} must be a whole number of at least ${least}`);
    }
  }
}
