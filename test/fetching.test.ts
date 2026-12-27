import { afterEach, describe, expect, it, vi } from 'vitest';
import { AddressRefused, FetchFailed, Fetcher } from '../src/fetching/index.js';
import {
  address,
  FOREIGN_HOST,
  HOST,
  OPTIONS,
  OTHER_HOST,
  PUBLIC_ADDRESS,
  redirectTo,
  sourceAnswering,
  type Answer,
} from './support/source.js';

const FILE = Buffer.from('a file');
const givesTheFile: Answer = (_request, response) => void response.end(FILE);

/** Follows /1, /2, … up to [count] redirects, then gives the file. */
const redirectsTimes =
  (count: number): Answer =>
  (request, response) => {
    const step = Number(request.url?.slice(1));
    if (step >= count) {
      response.end(FILE);
    } else {
      redirectTo(response, address(`/${step + 1}`));
    }
  };

/** The failure of a fetch; the test fails when there is none. */
async function failureOf(fetching: Promise<Buffer>): Promise<unknown> {
  return fetching.then(
    () => expect.fail('the fetch succeeded'),
    (error: unknown) => error,
  );
}

describe('005 TC-003 only the listed hosts, also after redirects', () => {
  it.each([
    ['a listed host', givesTheFile, '/0'],
    [
      'a redirect to another listed host',
      ((request, response) =>
        request.headers.host === HOST
          ? redirectTo(response, address('/moved', OTHER_HOST))
          : response.end(FILE)) satisfies Answer,
      '/0',
    ],
    ['three redirects', redirectsTimes(3), '/0'],
  ])('005 TC-003 %s: the file arrives', async (_case, answer, path) => {
    // given
    const { fetcher } = await sourceAnswering(answer);

    // when
    const bytes = await fetcher.fetch(address(path));

    // then
    expect(bytes).toEqual(FILE);
  });

  it.each([
    ['four redirects', redirectsTimes(4)],
    [
      'a redirect to a foreign host',
      ((_request, response) => redirectTo(response, address('/', FOREIGN_HOST))) satisfies Answer,
    ],
    [
      'a redirect to http',
      ((_request, response) => redirectTo(response, `http://${HOST}/`)) satisfies Answer,
    ],
    [
      'a redirect without a target',
      ((_request, response) => response.writeHead(302).end()) satisfies Answer,
    ],
  ])('005 TC-003 %s: refused', async (_case, answer) => {
    // given
    const { fetcher, requests } = await sourceAnswering(answer);

    // when
    const failure = await failureOf(fetcher.fetch(address('/0')));

    // then
    expect(failure).toMatchObject({ name: 'FetchFailed', reason: 'redirect' });
    expect(requests.filter((request) => !request.startsWith(HOST))).toEqual([]);
  });

  it.each([
    ['a foreign host', address('/', FOREIGN_HOST)],
    ['http', `http://${HOST}/`],
    ['another port', `https://${HOST}:8443/`],
    ['credentials', `https://someone:secret@${HOST}/`],
    ['a user without a password', `https://someone@${HOST}/`],
    ['a listed name inside a foreign one', address('/', `${HOST}.${FOREIGN_HOST}`)],
    ['no address', 'not an address'],
  ])('005 TC-003 %s: refused without asking', async (_case, refused) => {
    // given
    const { fetcher, connections } = await sourceAnswering(givesTheFile);

    // when
    const failure = await failureOf(fetcher.fetch(refused));

    // then
    expect(failure).toBeInstanceOf(AddressRefused);
    expect(connections).toEqual([]);
  });
});

describe('005 TC-004 never into the own network', () => {
  it.each([['93.184.215.14'], ['2606:2800:21f:cb07:6820:80da:af6b:8b2c']])(
    '005 TC-004 public address %s: connected to exactly this one',
    async (resolved) => {
      // given
      const { fetcher, connections } = await sourceAnswering(givesTheFile, {
        resolve: () => Promise.resolve([resolved]),
      });

      // when
      await fetcher.fetch(address('/'));

      // then
      expect(connections).toEqual([resolved]);
    },
  );

  it.each([
    ['127.0.0.1'],
    ['10.0.0.1'],
    ['172.16.0.1'],
    ['192.168.1.1'],
    ['169.254.169.254'],
    ['100.64.0.1'],
    ['0.0.0.0'],
    ['::1'],
    ['fc00::1'],
    ['fe80::1'],
    ['::ffff:10.0.0.1'],
    ['2002:a00:1::'],
    ['93.184.215.14, 10.0.0.1'],
  ])('005 TC-004 %s: no connection', async (resolved) => {
    // given
    const { fetcher, connections } = await sourceAnswering(givesTheFile, {
      resolve: () => Promise.resolve(resolved.split(', ')),
    });

    // when
    const failure = await failureOf(fetcher.fetch(address('/')));

    // then
    expect(failure).toMatchObject({ name: 'FetchFailed', reason: 'private-address' });
    expect(connections).toEqual([]);
  });

  it('005 TC-004 public, private after a redirect: no second connection', async () => {
    // given
    const { fetcher, connections } = await sourceAnswering(
      (_request, response) => redirectTo(response, address('/', OTHER_HOST)),
      { resolve: (name) => Promise.resolve([name === HOST ? PUBLIC_ADDRESS : '10.0.0.1']) },
    );

    // when
    const failure = await failureOf(fetcher.fetch(address('/')));

    // then
    expect(failure).toMatchObject({ reason: 'private-address' });
    expect(connections).toEqual([PUBLIC_ADDRESS]);
  });
});

describe('005 TC-006 the limit of the size', () => {
  const LIMIT = 10_240;

  it('005 TC-006 exactly 10 KB: accepted', async () => {
    // given
    const file = Buffer.alloc(LIMIT, 1);
    const { fetcher } = await sourceAnswering((_request, response) => void response.end(file), {
      options: { maxBytes: LIMIT },
    });

    // when
    const bytes = await fetcher.fetch(address('/'));

    // then
    expect(bytes).toEqual(file);
  });

  it.each([
    ['without a length', {}],
    ['with a length', { 'content-length': String(LIMIT * 10) }],
  ])('005 TC-006 one byte more, %s: refused before the end of the file', async (_case, headers) => {
    // given: the rest of the file never comes, so waiting for its end would run into the time limit
    const { fetcher } = await sourceAnswering(
      (_request, response) => void response.writeHead(200, headers).write(Buffer.alloc(LIMIT + 1)),
      { options: { maxBytes: LIMIT } },
    );

    // when
    const failure = await failureOf(fetcher.fetch(address('/')));

    // then
    expect(failure).toMatchObject({ reason: 'too-large' });
  });

  it.each(['maxBytes', 'timeoutMs', 'maxRedirects', 'maxConcurrent'] as const)(
    '005 TC-006 %s missing: the fetcher cannot be built',
    (missing) => {
      // given
      const options = { ...OPTIONS, [missing]: undefined };

      // when
      const building = () => new Fetcher(options);

      // then
      expect(building).toThrow(missing);
    },
  );
});

describe('005 TC-007 the time limit of a fetch', () => {
  const LIMIT_MS = 300;

  it('005 TC-007 an answer within the limit: the file arrives', async () => {
    // given
    const { fetcher } = await sourceAnswering(
      (_request, response) => void setTimeout(() => response.end(FILE), 50),
      { options: { timeoutMs: LIMIT_MS } },
    );

    // when
    const bytes = await fetcher.fetch(address('/'));

    // then
    expect(bytes).toEqual(FILE);
  });

  it.each([
    ['no answer', (() => undefined) satisfies Answer],
    [
      'a trickling file',
      ((_request, response) => {
        const drip = setInterval(() => response.write('.'), 20);
        response.on('close', () => clearInterval(drip));
      }) satisfies Answer,
    ],
    [
      'two slow redirects, too long together',
      ((request, response) =>
        void setTimeout(
          () => redirectsTimes(2)(request, response),
          LIMIT_MS * 0.6,
        )) satisfies Answer,
    ],
  ])('005 TC-007 %s: aborted at the limit', async (_case, answer) => {
    // given
    const { fetcher } = await sourceAnswering(answer, { options: { timeoutMs: LIMIT_MS } });
    const start = performance.now();

    // when
    const failure = await failureOf(fetcher.fetch(address('/0')));

    // then
    expect(failure).toMatchObject({ reason: 'timeout' });
    expect(performance.now() - start).toBeLessThan(LIMIT_MS * 2);
  });

  it('005 TC-007 the name is never resolved: aborted at the limit', async () => {
    // given
    const { fetcher } = await sourceAnswering(givesTheFile, {
      options: { timeoutMs: LIMIT_MS },
      resolve: () => new Promise(() => undefined),
    });

    // when
    const failure = await failureOf(fetcher.fetch(address('/')));

    // then
    expect(failure).toMatchObject({ reason: 'timeout' });
  });
});

describe('005 TC-008 at most two fetches at once', () => {
  it('005 TC-008 five files: never more than two open, the others in order, also after a failure', async () => {
    // given
    const open = new Map<string, () => void>();
    const order: string[] = [];
    const { fetcher } = await sourceAnswering((request, response) => {
      const path = request.url ?? '';
      order.push(path);
      open.set(path, () => {
        open.delete(path);
        response.writeHead(path === '/1' ? 500 : 200).end(FILE);
      });
    });

    // when
    const fetches = ['/1', '/2', '/3', '/4', '/5'].map((path) =>
      fetcher.fetch(address(path)).catch(() => undefined),
    );
    const openAtOnce: number[] = [];
    for (const path of ['/1', '/2', '/3', '/4', '/5']) {
      await vi.waitFor(() => expect(open.has(path)).toBe(true));
      openAtOnce.push(open.size);
      open.get(path)?.();
    }
    await Promise.all(fetches);

    // then
    expect(Math.max(...openAtOnce)).toBe(2);
    expect(order.slice(2)).toEqual(['/3', '/4', '/5']);
  });
});

describe('005 TC-009 a pause after being throttled', () => {
  afterEach(() => void vi.useRealTimers());
  const NOW = new Date('2026-12-27T12:00:00Z');
  const throttledBy =
    (retryAfter: string | undefined): Answer =>
    (request, response) => {
      const headers = retryAfter === undefined ? {} : { 'retry-after': retryAfter };
      if (request.url === '/first') {
        response.writeHead(429, headers).end();
      } else {
        response.end(FILE);
      }
    };

  it.each([
    ['30 seconds, after 29', '30', 29, 1],
    ['a time in 30 seconds, after 29', new Date(NOW.getTime() + 30_000).toUTCString(), 29, 1],
    ['nothing said, after 59', undefined, 59, 1],
    ['something unreadable, after 59', 'soon', 59, 1],
  ])('005 TC-009 %s: refused at once', async (_case, retryAfter, after, rest) => {
    // given
    vi.useFakeTimers({ toFake: ['Date'], now: NOW });
    const { fetcher, requests } = await sourceAnswering(throttledBy(retryAfter));
    const first = await failureOf(fetcher.fetch(address('/first')));
    vi.setSystemTime(NOW.getTime() + after * 1000);

    // when
    const failure = await failureOf(fetcher.fetch(address('/second')));

    // then
    expect(first).toMatchObject({ reason: 'throttled', status: 429 });
    expect(failure).toMatchObject({ reason: 'paused', retryAfterSeconds: rest });
    expect(requests).toEqual([`${HOST}/first`]);
  });

  it.each([
    ['30 seconds, after 30', '30', 30],
    ['a time in 30 seconds, after 30', new Date(NOW.getTime() + 30_000).toUTCString(), 30],
    ['nothing said, after 60', undefined, 60],
  ])('005 TC-009 %s: fetched', async (_case, retryAfter, after) => {
    // given
    vi.useFakeTimers({ toFake: ['Date'], now: NOW });
    const { fetcher } = await sourceAnswering(throttledBy(retryAfter));
    await failureOf(fetcher.fetch(address('/first')));
    vi.setSystemTime(NOW.getTime() + after * 1000);

    // when
    const bytes = await fetcher.fetch(address('/second'));

    // then
    expect(bytes).toEqual(FILE);
  });

  it('005 TC-009 two running, three waiting, the first gets 429: none of the three goes out', async () => {
    // given
    let releaseSecond: () => void = () => undefined;
    const { fetcher, requests } = await sourceAnswering((request, response) => {
      if (request.url === '/2') {
        releaseSecond = () => response.end(FILE);
      } else {
        response.writeHead(429, { 'retry-after': '30' }).end();
      }
    });
    const second = fetcher.fetch(address('/2'));
    await vi.waitFor(() => expect(requests).toHaveLength(1));

    // when
    const [first, ...waiting] = await Promise.all(
      ['/1', '/3', '/4', '/5'].map((path) => failureOf(fetcher.fetch(address(path)))),
    );

    // then
    expect(first).toMatchObject({ reason: 'throttled', retryAfterSeconds: 30 });
    expect(waiting).toHaveLength(3);
    for (const failure of waiting) {
      expect(failure).toMatchObject({ reason: 'paused', retryAfterSeconds: 30 });
    }
    releaseSecond();
    await expect(second).resolves.toEqual(FILE);
    expect(requests).toEqual([`${HOST}/2`, `${HOST}/1`]);
  });
});

describe('005 TC-003 what else the source answers', () => {
  it('005 TC-003 another status: the failure names it', async () => {
    // given
    const { fetcher } = await sourceAnswering(
      (_request, response) => void response.writeHead(404).end(),
    );

    // when
    const failure = await failureOf(fetcher.fetch(address('/')));

    // then
    expect(failure).toBeInstanceOf(FetchFailed);
    expect(failure).toMatchObject({ reason: 'status', status: 404 });
  });

  it.each([
    [
      'the connection breaks before the answer',
      ((request) => void request.socket.destroy()) satisfies Answer,
    ],
    [
      'the connection breaks in the middle of the file',
      ((request, response) => {
        response.writeHead(200, { 'content-length': '100' });
        response.write('half', () => request.socket.destroy());
      }) satisfies Answer,
    ],
  ])('005 TC-003 %s: no file', async (_case, answer) => {
    // given
    const { fetcher } = await sourceAnswering(answer);

    // when
    const failure = await failureOf(fetcher.fetch(address('/')));

    // then
    expect(failure).toMatchObject({ reason: 'connection' });
  });
});
