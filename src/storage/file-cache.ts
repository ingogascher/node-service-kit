/** Files up to a total size; what was not read for the longest time goes first (`node-service-kit/storage`). */
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readdir, readFile, rename, rm, stat, utimes, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { requireLimits } from '../limits.js';

const UNFINISHED = '.tmp';
/** The names this cache gives; everything else in the directory is not its own. */
const OWN_NAME = /^[0-9a-f]{64}$/;

/** The files by name with their size, the one read last at the end. */
type Files = Map<string, number>;

export class FileCache {
  private files: Files | undefined;
  private usedBytes = 0;
  private lastUse = 0;
  /** Everything that changes the files runs one after the other. */
  private last: Promise<unknown> = Promise.resolve();

  /** `directory` belongs to this cache alone; one process uses it at a time. */
  public constructor(
    private readonly directory: string,
    private readonly maxBytes: number,
  ) {
    requireLimits({ maxBytes });
  }

  /** The file stored under the key, if it is there; one that someone else cut short counts as missing. */
  public get(key: string): Promise<Buffer | undefined> {
    return this.inTurn(async (files) => {
      const name = nameOf(key);
      const size = files.get(name);
      if (size === undefined) {
        return undefined;
      }
      try {
        const bytes = await readFile(join(this.directory, name));
        if (bytes.length !== size) {
          await this.remove(files, name);
          return undefined;
        }
        files.delete(name);
        files.set(name, size);
        await this.markUsed(name);
        return bytes;
      } catch (error) {
        if (!isMissing(error)) {
          throw error;
        }
        this.forget(files, name);
        return undefined;
      }
    });
  }

  /** Stores a file, whole or not at all; one larger than the whole cache is not kept. */
  public put(key: string, bytes: Buffer): Promise<void> {
    return this.inTurn(async (files) => {
      const name = nameOf(key);
      if (bytes.length > this.maxBytes) {
        await this.remove(files, name);
        return;
      }
      await this.makeRoom(files, bytes.length - (files.get(name) ?? 0), name);
      await this.write(name, bytes);
      this.forget(files, name);
      files.set(name, bytes.length);
      this.usedBytes += bytes.length;
    });
  }

  /** Removes what was not read for the longest time until there is room; the file about to be replaced stays. */
  private async makeRoom(files: Files, needed: number, replaced: string): Promise<void> {
    for (const oldest of files.keys()) {
      if (this.usedBytes + needed <= this.maxBytes) {
        return;
      }
      if (oldest !== replaced) {
        await this.remove(files, oldest);
      }
    }
  }

  /** Runs after everything that came before, with the list of files; a failed reading of it is repeated next time. */
  private inTurn<Result>(task: (files: Files) => Promise<Result>): Promise<Result> {
    const run = this.last.then(async () => task((this.files ??= await this.readDirectory())));
    this.last = run.catch(() => undefined);
    return run;
  }

  /** What an earlier process left, the one read last at the end; half-written and empty files go. */
  private async readDirectory(): Promise<Files> {
    await mkdir(this.directory, { recursive: true });
    const found: { name: string; size: number; used: number }[] = [];
    for (const name of await readdir(this.directory)) {
      if (name.endsWith(UNFINISHED)) {
        await rm(join(this.directory, name), { force: true });
      } else if (OWN_NAME.test(name)) {
        const { size, mtimeMs } = await stat(join(this.directory, name));
        if (size === 0) {
          await rm(join(this.directory, name), { force: true });
        } else {
          found.push({ name, size, used: mtimeMs });
        }
      }
    }
    found.sort((one, other) => one.used - other.used);
    this.lastUse = found.at(-1)?.used ?? 0;
    this.usedBytes = found.reduce((sum, { size }) => sum + size, 0);
    return new Map(found.map(({ name, size }) => [name, size]));
  }

  private async write(name: string, bytes: Buffer): Promise<void> {
    const unfinished = join(this.directory, `${randomUUID()}${UNFINISHED}`);
    try {
      await writeFile(unfinished, bytes, { flush: true });
      await rename(unfinished, join(this.directory, name));
    } catch (error) {
      await rm(unfinished, { force: true });
      throw error;
    }
    await this.markUsed(name);
  }

  /**
   * Notes the use as the time of the file, so that the order survives a restart; every use is later than the last. Where that
   * is not possible, only the order after a restart is lost, never the file.
   */
  private async markUsed(name: string): Promise<void> {
    this.lastUse = Math.max(Date.now(), Math.floor(this.lastUse) + 1);
    const time = new Date(this.lastUse);
    await utimes(join(this.directory, name), time, time).catch(() => undefined);
  }

  private async remove(files: Files, name: string): Promise<void> {
    if (files.has(name)) {
      await rm(join(this.directory, name), { force: true });
      this.forget(files, name);
    }
  }

  private forget(files: Files, name: string): void {
    this.usedBytes -= files.get(name) ?? 0;
    files.delete(name);
  }
}

/** A name of its own for every key, whatever characters it has. */
function nameOf(key: string): string {
  return createHash('sha256').update(key).digest('hex');
}

function isMissing(error: unknown): boolean {
  return (error as NodeJS.ErrnoException).code === 'ENOENT';
}
