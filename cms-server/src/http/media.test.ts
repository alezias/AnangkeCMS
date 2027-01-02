import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { MAX_UPLOAD_BYTES } from 'cms-contract';
import type { Hono } from 'hono';
import sharp from 'sharp';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { makeTestRoot, removeTestRoot } from '../../test/helpers/git.ts';
import { pngWithHeader } from '../../test/helpers/png.ts';
import { readMedia } from '../media/metadata.ts';
import type { FormValue } from '../references/public-form.ts';
import { mediaRoutes } from './media.ts';

const ORIGIN = 'http://cms.localhost:4400';

// A 1×1 PNG.
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);
const sha256 = (bytes: Uint8Array) =>
  createHash('sha256').update(bytes).digest('hex');
const PNG_HASH = sha256(PNG);

// A 40×30 image in the given format.
const solid = (format: 'png' | 'jpeg' | 'webp' | 'avif' | 'gif' | 'tiff') =>
  sharp({
    create: { width: 40, height: 30, channels: 3, background: '#09f' },
  })
    [format]()
    .toBuffer();

// A body of `count` chunks of `size` bytes, pulled only when read.
function countedBody(count: number, size: number) {
  const state = { pulled: 0 };
  const stream = new ReadableStream<Uint8Array>(
    {
      pull(controller) {
        if (state.pulled === count) {
          controller.close();
          return;
        }
        state.pulled += 1;
        controller.enqueue(new Uint8Array(size));
      },
    },
    { highWaterMark: 0 },
  );
  return { stream, state };
}

let root: string;
let stagingDir: string;
let mediaFile: string;
let app: Hono;
beforeEach(async () => {
  root = await makeTestRoot();
  stagingDir = path.join(root, 'staging');
  mediaFile = path.join(root, 'media.json');
  app = mediaRoutes({ stagingDir, mediaFile, cmsOrigin: ORIGIN });
});
afterEach(async () => {
  await removeTestRoot(root);
});

const upload = (
  body: BodyInit | Buffer,
  type: string,
  headers: Record<string, string> = {},
) =>
  app.request('/api/media', {
    method: 'POST',
    headers: { 'content-type': type, ...headers },
    body,
    duplex: 'half',
  } as RequestInit);
const get = (name: string, headers: Record<string, string> = {}) =>
  app.request(`/media/staging/${name}`, { headers });
const text = async (response: Response) => response.text();
const uploadJson = async (bytes: BodyInit, type: string) =>
  (await (await upload(bytes, type)).json()) as {
    id: string;
    url: string;
    width: number;
    height: number;
    format: string;
  };

describe('POST /api/media: the answer and the stored file', () => {
  it('answers 201 with exactly id, url, width, height and format', async () => {
    const response = await upload(PNG, 'image/png');
    expect(response.status).toBe(201);
    expect(response.headers.get('content-type')).toContain('application/json');
    expect(await response.json()).toEqual({
      id: PNG_HASH,
      url: `${ORIGIN}/media/staging/${PNG_HASH}.png`,
      width: 1,
      height: 1,
      format: 'png',
    });
  });

  it('stores the bytes under <sha256>.<ext> in the staging folder, and nothing else', async () => {
    await upload(PNG, 'image/png');
    expect(fs.readdirSync(stagingDir)).toEqual([`${PNG_HASH}.png`]);
    expect(fs.readFileSync(path.join(stagingDir, `${PNG_HASH}.png`))).toEqual(
      PNG,
    );
  });

  it('records the measures in media.json under the id', async () => {
    await upload(PNG, 'image/png');
    expect(await readMedia(mediaFile)).toEqual(
      new Map([[PNG_HASH, { width: 1, height: 1, format: 'png' }]]),
    );
  });

  it('names JPEG `jpg`, as ImageMetadata does, and measures the real size', async () => {
    const body = await upload(await solid('jpeg'), 'image/jpeg');
    expect(await body.json()).toMatchObject({
      width: 40,
      height: 30,
      format: 'jpg',
    });
  });

  it.each([
    ['webp', 'webp'],
    ['avif', 'avif'],
    ['gif', 'gif'],
  ] as const)('names a %s image .%s from its bytes', async (kind, ext) => {
    const bytes = await solid(kind);
    const json = await uploadJson(bytes, `image/${kind}`);
    expect(json.url).toBe(`${ORIGIN}/media/staging/${sha256(bytes)}.${ext}`);
    expect(json.format).toBe(ext);
  });

  it('takes the extension from the bytes, not from the declared type', async () => {
    const json = await uploadJson(PNG, 'image/jpeg');
    expect(json.url).toBe(`${ORIGIN}/media/staging/${PNG_HASH}.png`);
  });

  it('stores the same image twice under one name', async () => {
    const first = await uploadJson(PNG, 'image/png');
    const second = await uploadJson(PNG, 'image/png');
    expect(second.url).toBe(first.url);
    expect(fs.readdirSync(stagingDir)).toEqual([`${PNG_HASH}.png`]);
  });

  it('answers 415 with the code media-unreadable for bytes that are not a readable image', async () => {
    const response = await upload('not an image', 'image/png');
    expect(response.status).toBe(415);
    expect(await response.json()).toEqual({
      error: 'media-unreadable',
      message: 'Not a readable image',
    });
    expect(fs.existsSync(stagingDir)).toBe(false);
  });

  it('answers 415 to SVG and TIFF bytes, which are measured and refused whatever the type', async () => {
    const svg = Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="10" height="10"/></svg>',
    );
    expect((await upload(svg, 'image/png')).status).toBe(415);
    expect((await upload(await solid('tiff'), 'image/png')).status).toBe(415);
  });

  it('answers 415 to a header whose pixel count is over the limit (a decompression bomb)', async () => {
    const response = await upload(pngWithHeader(20000, 20000), 'image/png');
    expect(response.status).toBe(415);
    expect(await response.json()).toEqual({
      error: 'media-unreadable',
      message: 'Not a readable image',
    });
    expect(fs.existsSync(stagingDir)).toBe(false);
  });

  it('lists the supported types in the 415 answer for an unsupported declared type', async () => {
    const response = await upload('<svg/>', 'image/svg+xml');
    expect(response.status).toBe(415);
    expect(await response.json()).toEqual({
      error: 'media-type',
      message:
        'Supported types: image/png, image/jpeg, image/webp, image/avif, image/gif',
    });
  });

  it.each([
    'image/bmp',
    'image/tiff',
    'image/jpg',
    'image/x-png',
    'image/PNG',
    'image/',
  ])('answers 415 to the declared type %s', async (type) => {
    expect((await upload(PNG, type)).status).toBe(415);
  });
});

describe('POST /api/media: hidden data', () => {
  // A JPEG with a made-up place and camera, turned by its orientation tag.
  const turned = () =>
    sharp({
      create: { width: 40, height: 30, channels: 3, background: '#09f' },
    })
      .withExif({
        IFD0: { Make: 'TestMake' },
        IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '1/1 2/1 3/1' },
      })
      .withMetadata({ orientation: 6 })
      .jpeg()
      .toBuffer();

  it('stores the image without it, under the hash of the clean bytes', async () => {
    const source = await turned();
    const json = await uploadJson(source, 'image/jpeg');
    const stored = fs.readFileSync(path.join(stagingDir, `${json.id}.jpg`));
    expect(json.id).toBe(sha256(stored));
    expect(json.id).not.toBe(sha256(source));
    expect(stored.includes('TestMake')).toBe(false);
    const { exif, orientation } = await sharp(stored).metadata();
    expect({ length: exif?.length, orientation }).toEqual({
      length: 32,
      orientation: 6,
    });
    expect(await readMedia(mediaFile)).toEqual(
      new Map([[json.id, { width: 30, height: 40, format: 'jpg' }]]),
    );
    expect(json).toMatchObject({ width: 30, height: 40 });
  });

  // The numbers the build gives: only a JPEG swaps its sides, and an AVIF keeps its coded size.
  it.each([
    ['jpg', 'jpeg', 30, 40],
    ['png', 'png', 40, 30],
    ['webp', 'webp', 40, 30],
    ['avif', 'avif', 40, 30],
  ] as const)(
    'answers and records the size the build gives a turned %s',
    async (format, encoder, width, height) => {
      const source = await sharp({
        create: { width: 40, height: 30, channels: 3, background: '#09f' },
      })
        .withMetadata({ orientation: 6 })
        [encoder]()
        .toBuffer();
      const json = await uploadJson(source, `image/${encoder}`);
      expect(json).toMatchObject({ width, height, format });
      expect(await readMedia(mediaFile)).toEqual(
        new Map([[json.id, { width, height, format }]]),
      );
    },
  );

  it('refuses a file that can be measured but not cleaned, and stores nothing', async () => {
    // A PNG that stops inside its picture data: its header can be read, the rest cannot be followed.
    const whole = await solid('png');
    const cut = whole.subarray(0, whole.indexOf('IDAT') + 6);
    const response = await upload(cut, 'image/png');
    expect(response.status).toBe(415);
    expect(await response.json()).toEqual({
      error: 'media-unreadable',
      message: 'Not a readable image',
    });
    expect(fs.existsSync(stagingDir)).toBe(false);
    expect(fs.existsSync(mediaFile)).toBe(false);
  });
});

describe('POST /api/media: content type', () => {
  const type = async (contentType: string) =>
    (await upload(PNG, contentType)).status;

  it('takes the type before any parameter, ignoring spaces around it', async () => {
    expect(await type('image/png; charset=binary')).toBe(201);
    expect(await type('image/png ;x=1')).toBe(201);
    expect(await type('image/jpeg;q=1')).toBe(201);
  });

  it('answers 404 unless the content type starts with image/', async () => {
    expect(await type('text/image/png')).toBe(404);
    expect(await type('application/image/png')).toBe(404);
    expect(await type('IMAGE/PNG')).toBe(404);
    const noType = await app.request('/api/media', {
      method: 'POST',
      body: new Uint8Array([1]),
    });
    expect(noType.status).toBe(404);
  });

  it('answers 403 Forbidden to cross-site uploads, also with a valid image', async () => {
    const response = await upload(PNG, 'image/png', {
      'sec-fetch-site': 'cross-site',
    });
    expect(response.status).toBe(403);
    expect(await text(response)).toBe('Forbidden');
  });

  it('allows uploads from the same origin and from same-site pages', async () => {
    expect(
      (await upload(PNG, 'image/png', { 'sec-fetch-site': 'same-origin' }))
        .status,
    ).toBe(201);
    expect(
      (await upload(PNG, 'image/png', { 'sec-fetch-site': 'same-site' }))
        .status,
    ).toBe(201);
  });
});

describe('POST /api/media: size', () => {
  it('has a limit of 10 MB', () => {
    expect(MAX_UPLOAD_BYTES).toBe(10 * 1024 * 1024);
  });

  it('answers an empty body as an image it cannot read', async () => {
    const response = await upload(new Uint8Array(0), 'image/png');
    expect(response.status).toBe(415);
    expect(await response.json()).toEqual({
      error: 'media-unreadable',
      message: 'Not a readable image',
    });
  });

  it('answers 413 to a body over the limit that declares its length', async () => {
    const response = await upload(
      new Uint8Array(MAX_UPLOAD_BYTES + 1),
      'image/png',
    );
    expect(response.status).toBe(413);
    expect(await response.json()).toEqual({
      error: 'media-size',
      message: 'Image must be between 1 byte and 10 MB',
    });
  });

  it('answers 413 to a body over the limit that does not declare its length, after reading up to the cap', async () => {
    const { stream, state } = countedBody(11, 1024 * 1024);
    const response = await upload(stream, 'image/png');
    expect(response.status).toBe(413);
    expect(await response.json()).toEqual({
      error: 'media-size',
      message: 'Image must be between 1 byte and 10 MB',
    });
    // Ten chunks of 1 MiB fit the cap, the eleventh passes it, and nothing after it is read.
    expect(state.pulled).toBe(11);
    expect(fs.existsSync(stagingDir)).toBe(false);
  });

  it('refuses a declared length over the limit without reading the body', async () => {
    const { stream, state } = countedBody(1, 1024);
    const response = await upload(stream, 'image/png', {
      'content-length': String(MAX_UPLOAD_BYTES + 1),
    });
    expect(response.status).toBe(413);
    expect(state.pulled).toBe(0);
  });

  it('stores nothing when the client disconnects mid-upload', async () => {
    const stream = new ReadableStream<Uint8Array>(
      {
        start(controller) {
          controller.enqueue(PNG);
          controller.error(new Error('client went away'));
        },
      },
      { highWaterMark: 0 },
    );
    const response = await upload(stream, 'image/png');
    expect(response.status).toBe(400);
    expect(fs.existsSync(stagingDir)).toBe(false);
    expect(fs.existsSync(mediaFile)).toBe(false);
  });

  it('records two uploads that arrive together', async () => {
    const jpeg = await solid('jpeg');
    await Promise.all([upload(PNG, 'image/png'), upload(jpeg, 'image/jpeg')]);
    const entries = await readMedia(mediaFile);
    expect([...entries.keys()].sort()).toEqual([PNG_HASH, sha256(jpeg)].sort());
  });
});

describe('POST /api/media: preflight and other methods', () => {
  it('answers a CORS preflight with no CORS headers', async () => {
    const response = await app.request('/api/media', {
      method: 'OPTIONS',
      headers: {
        origin: 'http://evil.test',
        'access-control-request-method': 'POST',
        'access-control-request-headers': 'content-type',
      },
    });
    expect(response.status).toBe(404);
    expect(response.headers.get('access-control-allow-origin')).toBeNull();
    expect(response.headers.get('access-control-allow-methods')).toBeNull();
  });

  it('has no GET or PUT on /api/media', async () => {
    expect((await app.request('/api/media')).status).toBe(404);
    expect(
      (await app.request('/api/media', { method: 'PUT', body: PNG })).status,
    ).toBe(404);
  });
});

describe('GET /media/staging/<name>', () => {
  it('serves an uploaded image with the safe headers', async () => {
    await upload(PNG, 'image/png');
    const response = await get(`${PNG_HASH}.png`);
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('image/png');
    expect(response.headers.get('x-content-type-options')).toBe('nosniff');
    expect(response.headers.get('cross-origin-resource-policy')).toBe(
      'cross-origin',
    );
    expect(response.headers.get('cache-control')).toBe(
      'public, max-age=31536000, immutable',
    );
    expect(Buffer.from(await response.arrayBuffer())).toEqual(PNG);
  });

  it.each([
    ['webp', 'image/webp'],
    ['avif', 'image/avif'],
    ['gif', 'image/gif'],
    ['jpeg', 'image/jpeg'],
  ] as const)('serves a %s upload as %s', async (kind, mime) => {
    const bytes = await solid(kind);
    const { url } = await uploadJson(bytes, mime);
    const response = await get(url.slice(url.lastIndexOf('/') + 1));
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe(mime);
  });

  it('is not refused for cross-site requests: the preview iframe is cross-site', async () => {
    await upload(PNG, 'image/png');
    const response = await get(`${PNG_HASH}.png`, {
      'sec-fetch-site': 'cross-site',
    });
    expect(response.status).toBe(200);
  });

  it('answers 404 Not Found to a well-formed name that is not stored', async () => {
    const response = await get(`${PNG_HASH}.png`);
    expect(response.status).toBe(404);
    expect(await text(response)).toBe('Not Found');
  });

  it.each([
    `${PNG_HASH.slice(1)}.png`,
    `${PNG_HASH}0.png`,
    `${PNG_HASH.toUpperCase()}.png`,
    `x${PNG_HASH}.png`,
    `${PNG_HASH}.jpeg`,
    `${PNG_HASH}.svg`,
    `${PNG_HASH}.PNG`,
    `${PNG_HASH}.png.bak`,
    `${PNG_HASH}.`,
    PNG_HASH,
    '0123456789abcdef.png',
    'abc.png',
    '0123456789abcdef.svg',
    '..%2Fsecret.png',
    '.png',
  ])('answers 404 to the name %j', async (name) => {
    const response = await get(name);
    expect(response.status).toBe(404);
    expect(await text(response)).toBe('Not Found');
  });

  it('answers 404 to a near-miss name even when a file with that name exists', async () => {
    fs.mkdirSync(stagingDir, { recursive: true });
    fs.writeFileSync(path.join(stagingDir, `x${PNG_HASH}.png`), PNG);
    fs.writeFileSync(path.join(stagingDir, `${PNG_HASH}.png.bak`), PNG);
    expect((await get(`x${PNG_HASH}.png`)).status).toBe(404);
    expect((await get(`${PNG_HASH}.png.bak`)).status).toBe(404);
  });

  it('does not reach a file outside the staging folder', async () => {
    fs.mkdirSync(stagingDir, { recursive: true });
    fs.writeFileSync(path.join(root, 'outside.png'), 'secret');
    expect((await get('..%2Foutside.png')).status).toBe(404);
    expect((await get('../outside.png')).status).toBe(404);
    expect((await get('..\\outside.png')).status).toBe(404);
  });
});

describe('POST /api/media?for=public', () => {
  const site = () => path.join(root, 'site');
  const publicApp = (base?: string, formValue?: FormValue) =>
    mediaRoutes({
      stagingDir,
      mediaFile,
      cmsOrigin: ORIGIN,
      publicUploads: {
        siteFolder: site(),
        publicFolder: 'images',
        base: async () => base,
        formValue,
      },
    });
  const post = (on: Hono, query: string, bytes: Buffer = PNG) =>
    on.request(`/api/media${query}`, {
      method: 'POST',
      headers: { 'content-type': 'image/png' },
      body: new Uint8Array(bytes),
    });
  const pathOf = async (response: Response) =>
    ((await response.json()) as { path?: string }).path;
  const HASH = PNG_HASH.slice(0, 8);

  it('takes the form of the path from the value and the base it is given', async () => {
    const formValue = vi.fn<FormValue>(async () => '/docs');
    const response = await post(
      publicApp('/docs', formValue),
      '?for=public&name=a.png',
    );
    expect(await pathOf(response)).toBe(`/docs/images/a-${HASH}.png`);
    expect(formValue).toHaveBeenCalledExactlyOnceWith(undefined, '/docs');
  });

  it('answers the public path beside the staged image, the same for the same upload', async () => {
    const on = publicApp();

    const response = await post(on, '?for=public&name=Team%20Photo.png');

    expect(response.status).toBe(201);
    expect(await response.json()).toEqual({
      id: PNG_HASH,
      url: `${ORIGIN}/media/staging/${PNG_HASH}.png`,
      width: 1,
      height: 1,
      format: 'png',
      path: `/images/team-photo-${HASH}.png`,
    });
    expect(
      await pathOf(await post(on, '?for=public&name=Team%20Photo.png')),
    ).toBe(`/images/team-photo-${HASH}.png`);
    expect(await pathOf(await post(on, '?for=public'))).toBe(
      `/images/image-${HASH}.png`,
    );
  });

  it('gives two pictures of one name two paths', async () => {
    const on = publicApp();
    const green = await sharp({
      create: { width: 2, height: 2, channels: 3, background: '#0f0' },
    })
      .png()
      .toBuffer();

    const first = await pathOf(await post(on, '?for=public&name=a.png'));
    const second = await pathOf(
      await post(on, '?for=public&name=a.png', green),
    );

    expect(first).toBe(`/images/a-${HASH}.png`);
    expect(second).toMatch(/^\/images\/a-[0-9a-f]{8}\.png$/);
    expect(second).not.toBe(first);
  });

  it('writes the form of the current value, in its folder', async () => {
    fs.mkdirSync(path.join(site(), 'public/brand'), { recursive: true });

    const response = await post(
      publicApp('/docs'),
      '?for=public&name=a.png&current=%2Fdocs%2Fbrand%2Fold.png',
    );

    expect(await pathOf(response)).toBe(`/docs/brand/a-${HASH}.png`);
  });

  it('names the file from the stored bytes, without the hidden data', async () => {
    const tagged = await sharp(await solid('jpeg'))
      .withExif({ IFD0: { Artist: 'somebody' } })
      .jpeg()
      .toBuffer();
    const response = await publicApp().request(
      '/api/media?for=public&name=a.jpg',
      {
        method: 'POST',
        headers: { 'content-type': 'image/jpeg' },
        body: new Uint8Array(tagged),
      },
    );
    const body = (await response.json()) as { id: string; path: string };

    expect(body.id).not.toBe(sha256(tagged));
    expect(body.path).toBe(`/images/a-${body.id.slice(0, 8)}.jpg`);
  });

  it('answers no path without for=public', async () => {
    const response = await post(publicApp(), '?for=source&name=a.png');

    expect(await pathOf(response)).toBeUndefined();
  });

  it('refuses for=public without a public folder to write to, and stages nothing', async () => {
    const response = await post(app, '?for=public&name=a.png');

    expect(response.status).toBe(404);
    expect(fs.existsSync(stagingDir)).toBe(false);
  });
});
