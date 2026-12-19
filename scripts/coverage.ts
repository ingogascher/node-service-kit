// make coverage: die Zeilenabdeckung des Testlaufs im Gate (make test-unit schreibt coverage/coverage-summary.json), ein
// Wert für das ganze Paket; rot unter der Untergrenze. Startet keinen Testlauf.
import { readFileSync } from 'node:fs';

// Die gemessene Abdeckung, abgerundet; mit dem Paket wächst sie nur — nie senken.
const FLOOR_PERCENT = 100;
const SUMMARY = 'coverage/coverage-summary.json';

interface CoverageSummary {
  total: { lines: { pct: number } };
}

function readSummary(): CoverageSummary | undefined {
  try {
    return JSON.parse(readFileSync(SUMMARY, 'utf8')) as CoverageSummary;
  } catch {
    return undefined;
  }
}

const summary = readSummary();
if (summary === undefined) {
  console.error(`coverage: no ${SUMMARY} — run make test-unit first`);
  process.exitCode = 1;
} else {
  const percent = summary.total.lines.pct;
  console.log(`coverage node-service-kit: ${percent} % of the lines (floor ${FLOOR_PERCENT} %)`);
  if (percent < FLOOR_PERCENT) {
    console.error(`coverage: ${percent} % is below the floor of ${FLOOR_PERCENT} %`);
    process.exitCode = 1;
  }
}
