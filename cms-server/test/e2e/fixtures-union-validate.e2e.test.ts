// End-to-end: the preview node of the flagged sample build validates a document of the fixtures-union collection (a
// discriminated union at its root). The node reads the flag from the build, not from its own environment, so the
// collection must be there at run time: without it a valid save is answered 422.
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { bundleJsonSchema } from 'preview-contract';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import {
  createSupervisor,
  type Supervisor,
} from '../../src/preview/supervisor.ts';

const CMS_DIR = path.resolve(import.meta.dirname, '../..');
const RENDERER_DIR = path.resolve(CMS_DIR, '../preview-render-server');
const BUNDLE = inject('bundleDir');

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

describe('the fixtures-union collection in the flagged build, at run time', () => {
  const secrets = {
    previewTokenSecret: randomBytes(32).toString('hex'),
    previewInternalSecret: randomBytes(32).toString('hex'),
  };
  let port = 0;
  let supervisor: Supervisor | undefined;

  beforeAll(async () => {
    port = await freePort();
    supervisor = createSupervisor({
      port,
      site: 'sample-site',
      editorOrigin: 'https://cms.example',
      secrets,
      siteConfig: path.join(RENDERER_DIR, 'sites/sample-site.config.ts'),
      siteFolder: path.resolve(RENDERER_DIR, '../sample-site'),
      readyTimeoutMs: 60_000,
    });
  });

  afterAll(async () => {
    await supervisor?.stop();
  });

  it('accepts a valid text document (no 422), and refuses an invalid one', async () => {
    const json: unknown = JSON.parse(
      fs.readFileSync(path.join(BUNDLE, 'manifest', 'bundle.json'), 'utf8'),
    );
    const bundleId = bundleJsonSchema.parse(json).bundleId;
    expect(await supervisor?.start({ bundleId, dir: BUNDLE })).toEqual({
      ok: true,
    });
    const validate = (value: unknown) =>
      fetch(`http://127.0.0.1:${port}/__preview/validate`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${secrets.previewInternalSecret}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          documents: { 'fixtures-union/text-note': value },
          media: {},
        }),
      });

    expect(
      (
        await validate({
          kind: 'text',
          title: 'Edited note',
          body: 'A short text note.',
        })
      ).status,
    ).toBe(200);
    expect(
      (await validate({ kind: 'text', title: 'Edited note' })).status,
    ).toBe(422);
  });
});
