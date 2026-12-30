// End-to-end: a hosted start with the real preview node. One port serves both public hosts: the Host header
// reaches the CMS or the preview node, any other is refused, and a bearer sent by a client opens nothing.
import { existsSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { request } from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { describe, expect, inject, it, vi } from 'vitest';
import { mergeDeployment } from '../../src/config/deployment.ts';
import { parseConfig } from '../../src/config/schema.ts';
import { type Running, realDeps, run } from '../../src/run.ts';
import type { ServerLock } from '../../src/server-lock.ts';
import { makeTestRoot, removeTestRoot, seedRemote } from '../helpers/git.ts';
import { rawRequest, statusOf } from '../helpers/raw-http.ts';

const CMS_DIR = path.resolve(import.meta.dirname, '../..');
const RENDERER_DIR = path.resolve(CMS_DIR, '../preview-render-server');
const BUNDLE = inject('bundleDir');
const INTERNAL_SECRET = 'd'.repeat(64);

/** A port that is free right now on 127.0.0.1. */
function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address() as net.AddressInfo;
      probe.close(() => resolve(port));
    });
  });
}

interface Answer {
  status: number;
  headers: Record<string, string | string[] | undefined>;
  body: string;
}

/** A request to `port` of 127.0.0.1 with its own Host, which `fetch` does not let a caller set. */
function ask(
  port: number,
  host: string,
  target: string,
  options: { method?: string; headers?: Record<string, string> } = {},
): Promise<Answer> {
  return new Promise((resolve, reject) => {
    const sent = request(
      {
        host: '127.0.0.1',
        port,
        path: target,
        method: options.method ?? 'GET',
        headers: { host, ...options.headers },
        agent: false,
      },
      (res) => {
        let body = '';
        res.setEncoding('utf8');
        res.on('data', (chunk) => {
          body += chunk;
        });
        res.on('end', () =>
          resolve({ status: res.statusCode ?? 0, headers: res.headers, body }),
        );
      },
    );
    sent.on('error', reject);
    sent.end();
  });
}

describe('run() in hosted mode with the real parts', () => {
  it('serves both hosts on one port, and keeps the preview node closed to a client', async () => {
    const root = await makeTestRoot();
    const dataDir = path.join(root, 'data');
    await mkdir(dataDir);
    const port = await freePort();
    let nodePort = await freePort();
    while (nodePort === port) nodePort = await freePort();
    const cmsHost = `cms.localhost:${port}`;
    const previewHost = `preview.localhost:${port}`;
    const remote = await seedRemote(root);
    const siteConfig = 'preview-render-server/sites/sample-site.config.ts';
    const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
    let running: Running | undefined;
    // The start keeps its lock, so the test frees it before it removes the folder.
    const locks: ServerLock[] = [];
    try {
      running = await run(
        ['--bundle', BUNDLE, path.join(root, 'cms.config.ts')],
        {
          CMS_PUBLIC_URL: `http://${cmsHost}`,
          PREVIEW_PUBLIC_URL: `http://${previewHost}`,
          PORT: String(port),
          DATA_DIR: dataDir,
          PREVIEW_INTERNAL_SECRET: INTERNAL_SECRET,
        },
        {
          ...realDeps,
          previewNodePort: nodePort,
          lockServer: async (folder) => {
            const lock = await realDeps.lockServer(folder);
            locks.push(lock);
            return lock;
          },
          // As in the other end-to-end start: the site config lies outside the config's folder.
          loadConfig: (_path, overrides = { origins: {} }) =>
            Promise.resolve({
              ...parseConfig(
                mergeDeployment(
                  {
                    site: 'sample-site',
                    remote,
                    previewSiteConfig: siteConfig,
                  },
                  overrides,
                ),
              ),
              previewSiteConfig: path.join(
                RENDERER_DIR,
                'sites',
                'sample-site.config.ts',
              ),
            }),
          logger,
        },
      );
      expect(existsSync(path.join(dataDir, '.cms/sample-site/repo/.git'))).toBe(
        true,
      );

      const status = await ask(port, cmsHost, '/api/status');
      expect(status.status).toBe(200);
      expect(JSON.parse(status.body)).toMatchObject({
        node: { state: 'ready', error: null },
      });

      // The bearer opens the node itself, and nothing through the public port.
      const bearer = { authorization: `Bearer ${INTERNAL_SECRET}` };
      const direct = await ask(nodePort, previewHost, '/__preview/config', {
        headers: bearer,
      });
      expect(direct.status).toBe(200);
      for (const target of ['/__preview/config', '/']) {
        const refused = await ask(port, previewHost, target, {
          headers: bearer,
        });
        expect(refused.status).toBe(401);
      }

      // The address the editor is given opens through the proxy: the token becomes the preview's cookie.
      const given = await ask(port, cmsHost, '/api/preview-url?path=%2F');
      expect(given.status).toBe(200);
      const address = new URL((JSON.parse(given.body) as { url: string }).url);
      expect(address.host).toBe(previewHost);
      const opened = await ask(
        port,
        previewHost,
        `${address.pathname}${address.search}`,
      );
      expect(opened.status).toBe(303);
      const cookie =
        String(opened.headers['set-cookie']).split(';', 1)[0] ?? '';
      const page = await ask(port, previewHost, '/', { headers: { cookie } });
      expect(page.status).toBe(200);
      expect(page.body).toContain('</html>');
      const config = await ask(port, previewHost, '/__preview/config', {
        headers: { cookie },
      });
      expect(JSON.parse(config.body)).toMatchObject({
        editorOrigins: [`http://${cmsHost}`],
      });

      for (const route of ['validate', 'warm']) {
        const answer = await ask(port, previewHost, `/__preview/${route}`, {
          method: 'POST',
          headers: { cookie, ...bearer },
        });
        expect([answer.status, answer.body]).toEqual([404, 'Not Found']);
      }

      for (const host of ['other.localhost', `localhost:${port}`]) {
        expect((await ask(port, host, '/api/status')).status).toBe(421);
      }
      // The health checks alone answer on a loopback name, as a container's own check asks them.
      for (const target of ['/healthz', '/readyz']) {
        expect((await ask(port, `127.0.0.1:${port}`, target)).status).toBe(200);
      }
      const twice = await rawRequest(port, [
        'GET /api/status HTTP/1.1',
        `Host: ${cmsHost}`,
        `Host: ${previewHost}`,
        'Connection: close',
      ]);
      expect(statusOf(twice)).toBe(421);

      const report = await ask(port, cmsHost, '/api/diagnostics');
      expect(report.status).toBe(200);
      expect(report.body).not.toContain(path.basename(root));
    } finally {
      await running?.stop();
      for (const lock of locks) lock.release();
      await removeTestRoot(root);
    }
  });
});
