import { mkdir, mkdtemp, readdir, rm, stat, truncate, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { FileCache } from '../src/storage/index.js';

/** What the file system refuses in a test: writing a file of this size, noting a time. */
const failing: { write: number; utimes: boolean } = vi.hoisted(() => ({
  write: -1,
  utimes: false,
}));
vi.mock('node:fs/promises', async (original) => {
  const real = await original<typeof import('node:fs/promises')>();
  return {
    ...real,
    writeFile: (...args: Parameters<typeof real.writeFile>) =>
      (args[1] as Buffer).length === failing.write
        ? Promise.reject(new Error('no space'))
        : real.writeFile(...args),
    utimes: (...args: Parameters<typeof real.utimes>) =>
      failing.utimes ? Promise.reject(new Error('not permitted')) : real.utimes(...args),
  };
});
afterEach(() => Object.assign(failing, { write: -1, utimes: false }));

const ENTRY_BYTES = 100;
const LIMIT = 3 * ENTRY_BYTES;
const entry = (letter: string): Buffer => Buffer.alloc(ENTRY_BYTES, letter);

async function emptyDirectory(): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), 'file-cache-'));
  onTestFinished(() => rm(directory, { recursive: true, force: true }));
  return directory;
}

async function usedBytes(directory: string): Promise<number> {
  const names = await readdir(directory);
  const sizes = await Promise.all(
    names.map(async (name) => (await stat(join(directory, name))).size),
  );
  return sizes.reduce((sum, size) => sum + size, 0);
}

/** Which of the keys the cache still has, by their content. */
async function kept(cache: FileCache, keys: string[]): Promise<string[]> {
  const found = await Promise.all(
    keys.map(async (key) => ((await cache.get(key))?.equals(entry(key)) === true ? key : '')),
  );
  return found.filter((key) => key !== '');
}

describe('005 TC-010 a cache with a limit', () => {
  it.each([
    ['while running', (cache: FileCache) => cache],
    ['after a restart', (_cache: FileCache, directory: string) => new FileCache(directory, LIMIT)],
  ])(
    '005 TC-010 %s: what was not read for the longest time goes first',
    async (_case, continueWith) => {
      // given
      const directory = await emptyDirectory();
      const first = new FileCache(directory, LIMIT);
      for (const key of ['A', 'B', 'C']) {
        await first.put(key, entry(key));
      }
      await first.get('A');
      const cache = continueWith(first, directory);

      // when
      await cache.put('D', entry('D'));

      // then
      expect(await kept(cache, ['A', 'B', 'C', 'D'])).toEqual(['A', 'C', 'D']);
      expect(await usedBytes(directory)).toBeLessThanOrEqual(LIMIT);
    },
  );

  it('005 TC-010 the same key again: replaced, not counted twice', async () => {
    // given
    const cache = new FileCache(await emptyDirectory(), LIMIT);
    for (const key of ['A', 'B', 'A']) {
      await cache.put(key, entry(key));
    }

    // when
    await cache.put('C', entry('C'));

    // then
    expect(await kept(cache, ['A', 'B', 'C'])).toEqual(['A', 'B', 'C']);
  });

  it('005 TC-010 a file larger than the whole cache: not kept, the others stay', async () => {
    // given
    const cache = new FileCache(await emptyDirectory(), LIMIT);
    await cache.put('A', entry('A'));

    // when
    await cache.put('large', Buffer.alloc(LIMIT + 1));

    // then
    expect(await cache.get('large')).toBeUndefined();
    expect(await kept(cache, ['A'])).toEqual(['A']);
  });

  it('005 TC-010 a half-written file of a stopped process: gone after the restart', async () => {
    // given
    const directory = await emptyDirectory();
    await new FileCache(directory, LIMIT).put('A', entry('A'));
    await writeFile(join(directory, 'something.tmp'), 'half');

    // when
    const cache = new FileCache(directory, LIMIT);
    const found = await cache.get('A');

    // then
    expect(found).toEqual(entry('A'));
    expect(await usedBytes(directory)).toBe(ENTRY_BYTES);
  });

  it.each<[string, (file: string) => Promise<void>, boolean]>([
    ['removed', (file) => rm(file), false],
    ['cut to nothing', (file) => truncate(file, 0), false],
    ['cut to nothing before a restart', (file) => truncate(file, 0), true],
  ])('005 TC-010 a file %s from outside: as if never stored', async (_case, damage, restart) => {
    // given
    const directory = await emptyDirectory();
    const cache = new FileCache(directory, LIMIT);
    await cache.put('A', entry('A'));
    await Promise.all((await readdir(directory)).map((name) => damage(join(directory, name))));

    // when
    const found = await (restart ? new FileCache(directory, LIMIT) : cache).get('A');

    // then
    expect(found).toBeUndefined();
  });

  it('005 TC-010 no place to write: storing fails, the next attempt is possible', async () => {
    // given: a file stands where the directory should be
    const place = join(await emptyDirectory(), 'cache');
    await writeFile(place, '');
    const cache = new FileCache(place, LIMIT);
    await expect(cache.put('A', entry('A'))).rejects.toThrow();
    await rm(place);

    // when
    await cache.put('A', entry('A'));

    // then
    expect(await kept(cache, ['A'])).toEqual(['A']);
  });

  it('005 TC-010 the writing fails: the file is missing, nothing half-written stays', async () => {
    // given: a directory stands where the file should go
    const directory = await emptyDirectory();
    const cache = new FileCache(directory, LIMIT);
    await cache.put('D', entry('D'));
    const [name = ''] = await readdir(directory);
    await cache.put('D', Buffer.alloc(LIMIT + 1));
    await mkdir(join(directory, name));

    // when
    const storing = cache.put('D', entry('D'));

    // then
    await expect(storing).rejects.toThrow();
    expect(await readdir(directory)).toEqual([name]);
    expect(await cache.get('D')).toBeUndefined();
  });

  it('005 TC-010 replacing fails: the earlier file stays', async () => {
    // given: writing fails for a file of 7 bytes only
    const cache = new FileCache(await emptyDirectory(), LIMIT);
    await cache.put('A', entry('A'));
    failing.write = 7;

    // when
    const storing = cache.put('A', Buffer.from('another'));

    // then
    await expect(storing).rejects.toThrow('no space');
    expect(await kept(cache, ['A'])).toEqual(['A']);
  });

  it('005 TC-010 the time of the reading cannot be noted: the file arrives', async () => {
    // given
    const cache = new FileCache(await emptyDirectory(), LIMIT);
    failing.utimes = true;
    await cache.put('A', entry('A'));

    // when
    const found = await cache.get('A');

    // then
    expect(found).toEqual(entry('A'));
  });

  it("005 TC-010 foreign files and directories in it: they stay and are in nobody's way", async () => {
    // given
    const directory = await emptyDirectory();
    await mkdir(join(directory, 'lost+found'));
    await writeFile(join(directory, 'notes.txt'), 'foreign');
    const cache = new FileCache(directory, LIMIT);

    // when
    for (const key of ['A', 'B', 'C', 'D']) {
      await cache.put(key, entry(key));
    }

    // then
    expect(await kept(cache, ['A', 'B', 'C', 'D'])).toEqual(['B', 'C', 'D']);
    expect(await readdir(directory)).toEqual(expect.arrayContaining(['lost+found', 'notes.txt']));
  });

  it('005 TC-010 a file that cannot be read: the caller learns of it', async () => {
    // given: a directory stands where the file was
    const directory = await emptyDirectory();
    const cache = new FileCache(directory, LIMIT);
    await cache.put('A', entry('A'));
    const [name = ''] = await readdir(directory);
    await rm(join(directory, name));
    await mkdir(join(directory, name));

    // when
    const reading = cache.get('A');

    // then
    await expect(reading).rejects.toThrow('EISDIR');
  });

  it('005 TC-010 without a limit: the cache cannot be built', () => {
    // given
    const limit = undefined as unknown as number;

    // when
    const building = () => new FileCache('/nowhere', limit);

    // then
    expect(building).toThrow('maxBytes');
  });
});
