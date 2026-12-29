import { describe, expect, it } from 'vitest';
import {
  createOverlayContext,
  currentOverlay,
  runModuleLoad,
  runWithOverlay,
} from './context.ts';
import { proxyData } from './data-proxy.ts';
import { createProbe, PROBE_DATA_TOKEN_CAP, probeResult } from './probe.ts';

const KEY = 'data:src/config/menu.json';
const built = { main: [{ name: 'Home' }], footer: [{ name: 'Terms' }] };
const withDocs = <T>(documents: Record<string, unknown>, fn: () => T) => {
  const context = createOverlayContext({ documents });
  return { value: runWithOverlay(context, fn), context };
};

describe('proxyData', () => {
  it('reads the built value outside a render and when the overlay has no such document', () => {
    const data = proxyData(KEY, built);
    expect(data.main[0]!.name).toBe('Home');
    expect(withDocs({}, () => data.main[0]!.name).value).toBe('Home');
  });

  it('reads the overlay document when there is one', () => {
    const data = proxyData(KEY, built);
    expect(
      withDocs(
        { [KEY]: { main: [{ name: 'Draft' }], footer: [] } },
        () => data.main[0]!.name,
      ).value,
    ).toBe('Draft');
  });

  it('works for spread, Object.keys and JSON, which need more than get', () => {
    const data = proxyData(KEY, built);
    const draft = { main: [], extra: 1 };
    const { value } = withDocs({ [KEY]: draft }, () => ({
      keys: Object.keys(data),
      spread: { ...data },
      json: JSON.stringify(data),
      has: 'extra' in data,
    }));
    expect(value.keys).toEqual(['main', 'extra']);
    expect(value.spread).toEqual(draft);
    expect(value.json).toBe(JSON.stringify(draft));
    expect(value.has).toBe(true);
  });

  it('a named export reads its own key of the overlay document', () => {
    const nav = proxyData(
      'data:src/config/config.json',
      { nav_button: { label: 'Go' } },
      'nav_button',
    );
    const { value } = withDocs(
      { 'data:src/config/config.json': { nav_button: { label: 'Draft go' } } },
      () => nav.label,
    );
    expect(value).toBe('Draft go');
  });

  it('falls back to the built value when the draft lacks that key or the document is null', () => {
    const nav = proxyData(
      'data:src/config/config.json',
      { nav_button: { label: 'Go' } },
      'nav_button',
    );
    expect(
      withDocs({ 'data:src/config/config.json': {} }, () => nav.label).value,
    ).toBe('Go');
    expect(
      withDocs({ 'data:src/config/config.json': null }, () => nav.label).value,
    ).toBe('Go');
  });

  it('an array document behaves as an array', () => {
    const list = proxyData('data:src/list.json', ['a', 'b']);
    expect(Array.isArray(list)).toBe(true);
    expect(
      withDocs({ 'data:src/list.json': ['x', 'y', 'z'] }, () =>
        list.map((s) => s.toUpperCase()),
      ).value,
    ).toEqual(['X', 'Y', 'Z']);
  });

  it('logs every read', () => {
    const data = proxyData(KEY, built);
    expect([...withDocs({}, () => data.main).context.reads]).toEqual([KEY]);
  });

  it('concurrent renders see their own drafts', async () => {
    const data = proxyData(KEY, built);
    const read = (name: string, delay: number) =>
      runWithOverlay(
        createOverlayContext({ documents: { [KEY]: { main: [{ name }] } } }),
        async () => {
          await new Promise((resolve) => setTimeout(resolve, delay));
          return data.main[0]!.name;
        },
      );
    expect(await Promise.all([read('A', 5), read('B', 1)])).toEqual(['A', 'B']);
  });
});

describe('proxyData in a probe render', () => {
  // Each test has its own file: what module code read is remembered per file.
  const probing = (documents: Record<string, unknown> = {}, setup = {}) => {
    const probe = createProbe(setup);
    return {
      probe,
      context: createOverlayContext({ documents, probeState: probe }),
    };
  };
  const file = {
    main: [
      { name: 'Home', url: '/' },
      { name: 'Blog', url: '/blog', icon: '/images/a.png' },
    ],
    width: '200',
  };

  it('gives texts and links a token and names the values it leaves', () => {
    const data = proxyData('data:probe-a.json', file);
    const { probe, context } = probing();
    const shown = runWithOverlay(context, () => structuredClone({ ...data }));
    expect(shown).toEqual({
      main: [
        { name: 'Home xcms1x', url: '/#xcms2x' },
        { name: 'Blog xcms3x', url: '/blog#xcms4x', icon: '/images/a.png' },
      ],
      width: '200',
    });
    const result = probeResult(probe);
    expect(result.tokens.xcms4x).toEqual({
      document: 'data:probe-a.json',
      path: ['main', 1, 'url'],
      kind: 'link',
    });
    expect(result.skipped).toEqual({
      'data:probe-a.json': [['main', 1, 'icon'], ['width']],
    });
    expect(file.main[0]?.name).toBe('Home');
  });

  it('replaces the draft, and a named export shares the tokens of the file', () => {
    const key = 'data:probe-b.json';
    const data = proxyData(key, file);
    const main = proxyData(key, file, 'main');
    const { probe, context } = probing({
      [key]: { main: [{ name: 'Draft', url: '/d' }] },
    });
    runWithOverlay(context, () => {
      expect(main[0]).toEqual({ name: 'Draft xcms1x', url: '/d#xcms2x' });
      expect(data.main).toBe(data.main);
      expect(data.main[0]).toBe(main[0]);
    });
    expect(probeResult(probe).tokens.xcms1x?.path).toEqual(['main', 0, 'name']);
  });

  it('serves the built value of an export the draft lacks', () => {
    const key = 'data:probe-c.json';
    const main = proxyData(key, file, 'main');
    const { context } = probing({ [key]: { width: '1' } });
    expect(runWithOverlay(context, () => main[0]?.name)).toBe('Home');
  });

  it('leaves a file whose root is a list whole', () => {
    const list = proxyData('data:probe-d.json', ['a', 'b']);
    const { probe, context } = probing();
    expect(runWithOverlay(context, () => [...list])).toEqual(['a', 'b']);
    expect(probeResult(probe)).toEqual({ tokens: {}, capped: false });
  });

  it('names a number and a list of mixed values, which the page may show', () => {
    const key = 'data:probe-i.json';
    const data = proxyData(key, { columns: 3, mixed: ['a', 1], wide: true });
    const { probe, context } = probing();
    expect(runWithOverlay(context, () => ({ ...data }))).toEqual({
      columns: 3,
      mixed: ['a', 1],
      wide: true,
    });
    expect(probeResult(probe)).toEqual({
      tokens: {},
      capped: false,
      skipped: { [key]: [['columns'], ['mixed']] },
    });
  });

  it('names the texts at the root, which a named import reads unseen, and gives them tokens', () => {
    const key = 'data:probe-l.json';
    const data = proxyData(key, {
      title: 'Hi',
      link: '/a',
      nav: { label: 'Go' },
    });
    const { probe, context } = probing();
    expect(runWithOverlay(context, () => ({ ...data }))).toEqual({
      title: 'Hi xcms1x',
      link: '/a#xcms2x',
      nav: { label: 'Go xcms3x' },
    });
    const { tokens, skipped } = probeResult(probe);
    expect(Object.values(tokens).map(({ path }) => path)).toEqual([
      ['title'],
      ['link'],
      ['nav', 'label'],
    ]);
    expect(skipped).toEqual({ [key]: [['title'], ['link']] });
  });

  it('serves a draft that became a list whole', () => {
    const key = 'data:probe-j.json';
    const data = proxyData<object>(key, { name: 'Home' });
    const { probe, context } = probing({ [key]: ['a'] });
    expect(runWithOverlay(context, () => Reflect.get(data, 0))).toBe('a');
    expect(probeResult(probe)).toEqual({ tokens: {}, capped: false });
  });

  it('module code reads the draft in a plain render and the built value outside one', () => {
    const key = 'data:probe-k.json';
    const data = proxyData(key, { name: 'Home' });
    const load = () => runModuleLoad(() => data.name);
    expect(withDocs({ [key]: { name: 'Draft' } }, load).value).toBe('Draft');
    expect(load()).toBe('Home');
    expect(runModuleLoad(currentOverlay)).toBeUndefined();
  });

  it('a plain render after a probe reads no token', () => {
    const data = proxyData('data:probe-e.json', file);
    const { context } = probing();
    expect(runWithOverlay(context, () => data.main[0]?.name)).toContain('xcms');
    expect(
      runWithOverlay(createOverlayContext(), () => JSON.stringify(data)),
    ).toBe(JSON.stringify(file));
  });

  it('module code gets no token, since it keeps what it read, and the file is then unsure', async () => {
    const data = proxyData('data:probe-f.json', file);
    const { probe, context } = probing();
    await runWithOverlay(context, async () => {
      const kept = await runModuleLoad(async () => {
        await Promise.resolve();
        return data.main;
      });
      expect(JSON.stringify(kept)).not.toContain('xcms');
      expect(data.main[0]?.name).toBe('Home xcms1x');
    });
    expect([...context.reads]).toEqual(['data:probe-f.json']);
    expect(probeResult(probe).skipped?.['data:probe-f.json']).toContainEqual([
      'main',
      0,
      'name',
    ]);

    // The module does not run again, so a later probe knows it too.
    const later = probing();
    runWithOverlay(later.context, () => data.main);
    expect(
      probeResult(later.probe).skipped?.['data:probe-f.json'],
    ).toContainEqual(['main', 0, 'name']);
  });

  it('names the fields of a file a client script imports, which keep their tokens', () => {
    const key = 'data:probe-g.json';
    const data = proxyData(key, { title: 'Hi' });
    const { probe, context } = probing({}, { clientRead: [key] });
    expect(runWithOverlay(context, () => data.title)).toBe('Hi xcms1x');
    expect(probeResult(probe).skipped).toEqual({ [key]: [['title']] });
  });

  it('a large file takes no token from the entries, and names the rest as skipped', () => {
    const key = 'data:probe-h.json';
    const texts = Array.from(
      { length: PROBE_DATA_TOKEN_CAP + 1 },
      (_, i) => `text ${i}`,
    );
    const data = proxyData(key, { texts });
    const { probe, context } = probing();
    expect(runWithOverlay(context, () => data.texts.at(-1))).toBe(texts.at(-1));
    const result = probeResult(probe);
    expect(Object.keys(result.tokens)).toHaveLength(PROBE_DATA_TOKEN_CAP);
    expect(result.capped).toBe(false);
    expect(result.skipped).toEqual({
      [key]: [['texts', PROBE_DATA_TOKEN_CAP]],
    });
  });
});

describe('proxyData in a probe that only records', () => {
  it('reads the file as it is and records the value of each token', () => {
    const data = proxyData('data:record.json', { title: 'Old pier' });
    const probe = createProbe({ record: true });
    const context = createOverlayContext({ probeState: probe });
    expect(runWithOverlay(context, () => data.title)).toBe('Old pier');
    expect([...probe.values!.entries()]).toStrictEqual([
      ['xcms1x', 'Old pier'],
    ]);
  });
});

describe('proxyData in a probe that records what a marker render leaves alone', () => {
  it('records a text build code reads and the path of an image', () => {
    const key = 'data:record-kept.json';
    const data = proxyData(key, {
      title: 'Old pier',
      photo: '/images/pier.png',
    });
    const probe = createProbe({
      record: true,
      buildTimeFields: { [key]: ['title'] },
    });
    const context = createOverlayContext({ probeState: probe });
    runWithOverlay(context, () => data.title);
    expect([...probe.values!.values()]).toStrictEqual([
      'Old pier',
      '/images/pier.png',
    ]);
  });
});

describe('proxyData in a probe that records past the caps', () => {
  it('records every value of a data file', () => {
    const count = PROBE_DATA_TOKEN_CAP + 1;
    const data = proxyData('data:many.json', {
      list: Array.from({ length: count }, (_, i) => `item ${i}`),
    });
    const probe = createProbe({ record: true });
    const context = createOverlayContext({ probeState: probe });
    runWithOverlay(context, () => data.list);
    expect(probe.values!.size).toBe(count);
  });
});
