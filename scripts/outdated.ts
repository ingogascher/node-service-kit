// make outdated: rot, wenn eine direkte Abhängigkeit (package.json) hinter ihrer neuesten stabilen Version gelockt ist.
// Eine Version zählt erst, wenn sie MIN_RELEASE_AGE_DAYS lang veröffentlicht ist (`time` der Registry je Version): ein
// frisches — womöglich kompromittiertes — Release erzwingt nie ein Update. Nie über das dist-tag `latest` hinaus. Ein
// Major-Update, das ein eigenes Vorhaben hat, ist eine Ausnahme in outdated-exceptions.json (Paketname -> Grund); sie
// gilt nur für den späteren Major: die neueste Version innerhalb des gelockten Majors zählt weiter. Eine Abhängigkeit,
// auf die die Registry nicht antwortet (`npm view` scheitert), blieb ungeprüft und ist ebenfalls rot. In der CI
// (GATE_CI gesetzt) warnt all das nur. Braucht das Netz.
import { execFile } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { promisify } from 'node:util';

const MIN_RELEASE_AGE_DAYS = 7;
const DAY_MS = 24 * 60 * 60 * 1000;
const STABLE = /^(\d+)\.(\d+)\.(\d+)$/;

/** What `npm view <name> versions dist-tags time --json` answers: every version and when it was published. */
interface RegistryDocument {
  versions: string[];
  'dist-tags': { latest: string };
  time: Record<string, string>;
}

/** One run of the check: the locked direct dependencies, the registry to ask and the day it runs. */
interface OutdatedCheck {
  locked: Record<string, string>;
  exceptions: Record<string, string>;
  registry: (name: string) => Promise<RegistryDocument>;
  now: Date;
  /** The CI (GATE_CI): what would make the check red only warns. */
  ci?: boolean;
}

interface OutdatedReport {
  red: boolean;
  lines: string[];
}

interface Manifest {
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
}

interface LockFile {
  packages: Record<string, { version?: string }>;
}

/** One line of the report and whether it makes the check red. */
interface Finding {
  line: string;
  fails: boolean;
}

const run = promisify(execFile);

function readJson<T>(path: string): T {
  return JSON.parse(readFileSync(path, 'utf8')) as T;
}

/** Major, minor and patch of a version; a pre-release or build suffix is ignored. */
function parts(version: string): number[] {
  return version.split(/[-+]/)[0]!.split('.').map(Number);
}

function compareVersions(left: string, right: string): number {
  const [a, b] = [parts(left), parts(right)];
  const differing = a.findIndex((part, index) => part !== b[index]);
  return differing === -1 ? 0 : a[differing]! - (b[differing] ?? 0);
}

function newestOf(versions: string[]): string | undefined {
  return versions.reduce<string | undefined>(
    (newest, version) =>
      newest === undefined || compareVersions(version, newest) > 0 ? version : newest,
    undefined,
  );
}

/** Every stable version up to `latest` that was published at least MIN_RELEASE_AGE_DAYS before `now`. */
function dueVersions(document: RegistryDocument, now: Date): string[] {
  const publishedBy = now.getTime() - MIN_RELEASE_AGE_DAYS * DAY_MS;
  const latest = document['dist-tags'].latest;
  return document.versions
    .filter((version) => STABLE.test(version) && compareVersions(version, latest) <= 0)
    .filter((version) => Date.parse(document.time[version] ?? '') <= publishedBy);
}

function update(name: string, locked: string, newest: string, exception?: string): Finding {
  return {
    line:
      `outdated: ${name} ${locked} -> ${newest}` +
      (exception === undefined ? '' : ` (exception: ${exception})`),
    fails: exception === undefined,
  };
}

/** The dependency, if it is behind its newest due version. An exception holds only for a later major: then the
 * newest due version of the locked major counts as well, and an update there is never excepted. */
function behind(
  name: string,
  locked: string,
  due: string[],
  exceptions: Record<string, string>,
): Finding[] {
  const newest = newestOf(due);
  if (newest === undefined || compareVersions(newest, locked) <= 0) {
    return [];
  }
  const lockedMajor = parts(locked)[0]!;
  const exception = parts(newest)[0]! > lockedMajor ? exceptions[name] : undefined;
  if (exception === undefined) {
    return [update(name, locked, newest)];
  }
  const sameMajor = newestOf(due.filter((version) => parts(version)[0] === lockedMajor));
  const withinMajor =
    sameMajor !== undefined && compareVersions(sameMajor, locked) > 0
      ? [update(name, locked, sameMajor)]
      : [];
  return [update(name, locked, newest, exception), ...withinMajor];
}

/** What the check reports for one dependency; a registry that does not answer is reported, never skipped. */
async function findingsFor(name: string, locked: string, check: OutdatedCheck): Promise<Finding[]> {
  let document: RegistryDocument;
  try {
    document = await check.registry(name);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    const level = check.ci ? 'warning' : 'error';
    return [{ line: `${level}: no answer from the registry for ${name}: ${reason}`, fails: true }];
  }
  return behind(name, locked, dueVersions(document, check.now), check.exceptions);
}

/** Every locked direct dependency behind its newest stable version published at least 7 days ago, and every one
 * the registry did not answer for. Red when one of them fails — never in the CI, where it only warns. */
async function checkOutdated(check: OutdatedCheck): Promise<OutdatedReport> {
  const found = (
    await Promise.all(
      Object.entries(check.locked).map(([name, locked]) => findingsFor(name, locked, check)),
    )
  ).flat();
  return {
    red: !check.ci && found.some((finding) => finding.fails),
    lines: found.map((finding) => finding.line),
  };
}

/** Asks the registry through npm (its configuration, proxy and retries); one version comes as a string. */
async function npmRegistry(name: string): Promise<RegistryDocument> {
  const { stdout } = await run('npm', ['view', name, 'versions', 'dist-tags', 'time', '--json']);
  const answer = JSON.parse(stdout) as RegistryDocument | (RegistryDocument & { versions: string });
  return { ...answer, versions: [answer.versions].flat() };
}

async function main(): Promise<void> {
  const manifest = readJson<Manifest>('package.json');
  const lock = readJson<LockFile>('package-lock.json');
  const names = Object.keys({ ...manifest.dependencies, ...manifest.devDependencies });
  const report = await checkOutdated({
    // A dependency missing from the lock file counts as 0.0.0, so any published version is due.
    locked: Object.fromEntries(
      names.map((name) => [name, lock.packages[`node_modules/${name}`]?.version ?? '0.0.0']),
    ),
    exceptions: readJson<Record<string, string>>('outdated-exceptions.json'),
    registry: npmRegistry,
    now: new Date(),
    ci: Boolean(process.env.GATE_CI),
  });
  for (const line of report.lines) {
    console.log(line);
  }
  if (report.red) {
    process.exitCode = 1;
  }
}

await main();
