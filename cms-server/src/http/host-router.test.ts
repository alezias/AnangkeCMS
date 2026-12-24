import type { Server } from 'node:http';
import net from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import {
  closeHard,
  listenOn,
  rawRequest,
  serve,
  statusOf,
} from '../../test/helpers/raw-http.ts';
import { createHostRouter, namesOrigin, refuseTunnels } from './host-router.ts';

const servers: Server[] = [];
afterEach(async () => {
  await Promise.all(servers.splice(0).map(closeHard));
});

const CMS = 'https://cms.example.com';
const PREVIEW = 'https://cms-preview.example.com';

async function rig(): Promise<number> {
  const server = serve(
    createHostRouter({
      cmsOrigin: CMS,
      previewOrigin: PREVIEW,
      cms: (req, res) => res.end(`cms ${req.headers.host}`),
      preview: (req, res) => res.end(`preview ${req.headers.host}`),
    }),
    { requireHostHeader: false },
  );
  refuseTunnels(server);
  servers.push(server);
  return listenOn(server);
}

const bodyOf = (answer: string): string =>
  answer.slice(answer.indexOf('\r\n\r\n') + 4);

describe('namesOrigin', () => {
  it.each([
    ['cms.example.com', CMS],
    ['CMS.Example.COM', CMS],
    ['cms.example.com:443', CMS],
    ['cms.example.com.', CMS],
    ['cms.example.com.:443', CMS],
    ['cms.example.com', 'https://cms.example.com.'],
    ['cms.localhost:4520', 'http://cms.localhost:4520'],
    ['cms.localhost', 'http://cms.localhost:4520'],
    ['cms.localhost:80', 'http://cms.localhost'],
    ['cms.example.com:8443', 'https://cms.example.com:8443'],
  ])('takes %s for %s', (host, origin) => {
    expect(namesOrigin(host, origin)).toBe(true);
  });

  it.each([
    ['cms.example.com:80', CMS],
    ['cms.example.com:4400', CMS],
    ['cms.example.com:0443', CMS],
    ['cms.example.com:', CMS],
    ['cms.example.com:443:443', CMS],
    ['cms.example.com:abc', CMS],
    ['cms.example.com..', CMS],
    ['.cms.example.com', CMS],
    ['cms.example.co', CMS],
    ['cms.example.com.evil.test', CMS],
    ['acms.example.com', CMS],
    ['cms-preview.example.com', CMS],
    ['cms.example.com, cms.example.com', CMS],
    ['user@cms.example.com', CMS],
    ['localhost', CMS],
    ['127.0.0.1', CMS],
    ['[::1]', CMS],
    ['', CMS],
    ['cms.localhost:443', 'http://cms.localhost'],
    ['cms.example.com:443', 'https://cms.example.com:8443'],
  ])('does not take %j for %s', (host, origin) => {
    expect(namesOrigin(host, origin)).toBe(false);
  });
});

describe('createHostRouter', () => {
  it('gives the CMS its requests with the Host written as the origin writes it', async () => {
    const answer = await rawRequest(await rig(), [
      'GET / HTTP/1.1',
      'Host: CMS.Example.com.:443',
      'Connection: close',
    ]);
    expect(bodyOf(answer)).toBe('cms cms.example.com');
  });

  it('gives the preview its requests with the Host as it came', async () => {
    const answer = await rawRequest(await rig(), [
      'GET / HTTP/1.1',
      'Host: CMS-Preview.example.com.',
      'Connection: close',
    ]);
    expect(bodyOf(answer)).toBe('preview CMS-Preview.example.com.');
  });

  it.each([
    ['another host', ['Host: other.example.com']],
    ['a loopback name', ['Host: localhost']],
    ['a loopback name with a port', ['Host: localhost:4400']],
    ['a loopback address', ['Host: 127.0.0.1']],
    ['an empty Host', ['Host: ']],
    ['no Host', []],
    ['two Hosts', ['Host: cms.example.com', 'Host: cms.example.com']],
    [
      'two Hosts of the two sides',
      ['Host: cms-preview.example.com', 'host: cms.example.com'],
    ],
  ])('answers 421 to %s', async (_, hosts) => {
    const answer = await rawRequest(await rig(), [
      'GET / HTTP/1.1',
      ...hosts,
      'Connection: close',
    ]);
    expect(statusOf(answer)).toBe(421);
    expect(JSON.parse(bodyOf(answer))).toEqual({
      error: 'misdirected',
      message: 'The Host header is not an address of this CMS.',
    });
  });
});

describe('createHostRouter and the health checks', () => {
  async function ask(target: string, ...hosts: string[]): Promise<string> {
    return rawRequest(await rig(), [
      `GET ${target} HTTP/1.1`,
      ...hosts,
      'Connection: close',
    ]);
  }

  it.each(
    [
      'localhost',
      'LocalHost:4400',
      '127.0.0.1',
      '127.0.0.1:4400',
      '[::1]:4400',
    ].flatMap((host) =>
      ['/healthz', '/readyz', '/readyz?x=1'].map((target) => [host, target]),
    ),
  )('gives the CMS %s %s', async (host, target) => {
    const answer = await ask(target ?? '', `Host: ${host}`);
    expect(bodyOf(answer)).toBe('cms cms.example.com');
  });

  it.each([
    '/',
    '/api/status',
    '/healthz/',
    '/healthzz',
    '/Healthz',
    '/api/healthz',
    '/healthz/../api/status',
    '//other/healthz',
    'http://localhost/healthz',
  ])('answers 421 to a loopback name that asks for %s', async (target) => {
    expect(statusOf(await ask(target, 'Host: localhost'))).toBe(421);
  });

  it.each([
    'localhost.example.com',
    'evil-localhost',
    'cms.localhost',
    '127.0.0.2',
    '127x0x0x1',
    '::1',
    'localhost:',
    'localhost:4400:1',
  ])('answers 421 to a health check that names %s', async (host) => {
    expect(statusOf(await ask('/healthz', `Host: ${host}`))).toBe(421);
  });

  it('answers 421 to a health check with two loopback Hosts', async () => {
    const answer = await ask('/healthz', 'Host: localhost', 'Host: localhost');
    expect(statusOf(answer)).toBe(421);
  });

  it('gives the preview host its own /healthz', async () => {
    const answer = await ask('/healthz', 'Host: cms-preview.example.com');
    expect(bodyOf(answer)).toBe('preview cms-preview.example.com');
  });
});

describe('refuseTunnels', () => {
  it.each([
    [
      'a WebSocket upgrade',
      ['GET / HTTP/1.1', 'Connection: Upgrade', 'Upgrade: websocket'],
    ],
    [
      'an h2c upgrade',
      ['GET / HTTP/1.1', 'Connection: Upgrade', 'Upgrade: h2c'],
    ],
    ['CONNECT', ['CONNECT 127.0.0.1:4520 HTTP/1.1']],
  ])('refuses %s and closes the connection', async (_, lines) => {
    const answer = await rawRequest(await rig(), [
      ...lines,
      'Host: cms-preview.example.com',
    ]);
    expect(answer).toBe(
      'HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n',
    );
  });

  it('goes on serving after a client resets a refused connection', async () => {
    const port = await rig();
    await new Promise<void>((resolve) => {
      const socket = net.connect(port, '127.0.0.1', () => {
        socket.write('CONNECT a:1 HTTP/1.1\r\nHost: a\r\n\r\n', () => {
          socket.resetAndDestroy();
          resolve();
        });
      });
    });
    const answer = await rawRequest(port, [
      'GET / HTTP/1.1',
      'Host: cms.example.com',
      'Connection: close',
    ]);
    expect(statusOf(answer)).toBe(200);
  });
});
