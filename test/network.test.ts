import { lookup } from 'node:dns/promises';
import { execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:tls';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { connectTo, internet } from '../src/fetching/network.js';

vi.mock('node:dns/promises', () => ({ lookup: vi.fn() }));

/** A key and a certificate for the name that nobody has signed. */
async function untrustedCertificate(name: string): Promise<{ key: Buffer; cert: Buffer }> {
  const directory = await mkdtemp(join(tmpdir(), 'certificate-'));
  onTestFinished(() => rm(directory, { recursive: true, force: true }));
  const [key, cert] = [join(directory, 'key.pem'), join(directory, 'cert.pem')];
  const names = ['-subj', `/CN=${name}`, '-addext', `subjectAltName=DNS:${name}`];
  const files = ['-keyout', key, '-out', cert];
  execFileSync(
    'openssl',
    [
      'req',
      '-x509',
      '-newkey',
      'ec',
      '-pkeyopt',
      'ec_paramgen_curve:P-256',
      '-nodes',
      ...names,
      ...files,
    ],
    { stdio: 'ignore' },
  );
  return { key: await readFile(key), cert: await readFile(cert) };
}

describe('005 TC-004 the way into the network', () => {
  it('005 TC-004 a certificate nobody trusts: nothing is sent', async () => {
    // given
    const received: Buffer[] = [];
    const server = createServer(await untrustedCertificate('images.example'), (socket) => {
      socket.on('data', (bytes: Buffer) => received.push(bytes)).on('error', () => undefined);
    });
    server.on('tlsClientError', () => undefined).listen(0, '127.0.0.1');
    onTestFinished(() => void server.close());
    await once(server, 'listening');

    // when
    const { port } = server.address() as AddressInfo;
    const connection = connectTo('127.0.0.1', port, 'images.example');
    connection.write('GET / HTTP/1.1\r\n\r\n');
    const [failure] = (await once(connection, 'close').catch((error: unknown) => [error])) as [
      Error,
    ];

    // then
    expect(failure).toMatchObject({ code: 'DEPTH_ZERO_SELF_SIGNED_CERT' });
    expect(received).toEqual([]);
  });

  it('005 TC-004 a name with several addresses: every one of them', async () => {
    // given
    const name = 'images.example';
    vi.mocked(lookup).mockResolvedValue([
      { address: '93.184.215.14', family: 4 },
      { address: '10.0.0.1', family: 4 },
    ] as never);

    // when
    const addresses = await internet.resolve(name);

    // then
    expect(addresses).toEqual(['93.184.215.14', '10.0.0.1']);
    expect(lookup).toHaveBeenCalledWith(name, { all: true });
  });

  it('005 TC-004 the port of https: nobody there on this computer, so no connection', async () => {
    // given an address of this computer that no server listens on
    const address = '127.0.0.99';

    // when
    const connection = internet.connect(address, 'images.example');
    const failure = await once(connection, 'close').catch((error: unknown) => error);

    // then
    expect(failure).toMatchObject({ code: 'ECONNREFUSED', address, port: 443 });
  });
});
