import { defineConfig } from 'vitest/config';

// Nur Unit-Tests, alles im selben Prozess. Die Abdeckung wird nur mit --coverage gesammelt (make test-unit);
// make coverage liest die Zusammenfassung dieses Laufs.
export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts'],
      reporter: ['text-summary', 'json-summary'],
      reportsDirectory: 'coverage',
    },
  },
});
