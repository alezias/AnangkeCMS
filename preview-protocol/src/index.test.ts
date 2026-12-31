import { describe, expect, it } from 'vitest';
import {
  isDraftMessage,
  isEditClicksMessage,
  isEditorMessage,
  isHoverNameMessage,
  isImagePlaceholderLimit,
  isOwnRule,
  isPageMessage,
  isProbeOptions,
  isProbeOptionsMessage,
  isScrollToMessage,
  keyPressOf,
  PROBE_EXCLUDE_CAP,
  PROTOCOL_VERSION,
  protocolMismatch,
  shortcutOf,
  stepOf,
} from './index.ts';

describe('the image placeholder limit', () => {
  it.each([
    ['image-placeholder', true],
    ['image-placeholder: landing/product', false],
    ['image-placeholder:', false],
    ['image-placeholders', false],
    ['image-placeholder-x', false],
    ['mdx-body', false],
    ['', false],
  ])('recognizes %j as the placeholder limit: %s', (limit, expected) => {
    expect(isImagePlaceholderLimit(limit)).toBe(expected);
  });
});

describe('isDraftMessage', () => {
  it('accepts a draft with documents and media', () => {
    expect(
      isDraftMessage({ type: 'preview:draft', documents: {}, media: {} }),
    ).toBe(true);
    expect(
      isDraftMessage({
        type: 'preview:draft',
        documents: { 'blog/a': null, 'data:x.json': { a: 1 } },
        media: { 'a.png': {} },
      }),
    ).toBe(true);
  });

  it.each([
    ['null', null],
    ['a string', 'preview:draft'],
    ['another type', { type: 'preview:ready', path: '/' }],
    ['a v1 draft', { type: 'preview:draft', region: 'blocks', props: {} }],
    ['documents missing', { type: 'preview:draft', media: {} }],
    [
      'documents as an array',
      { type: 'preview:draft', documents: [], media: {} },
    ],
    ['documents null', { type: 'preview:draft', documents: null, media: {} }],
    ['media missing', { type: 'preview:draft', documents: {} }],
    ['media as a string', { type: 'preview:draft', documents: {}, media: 'x' }],
  ])('rejects %s', (_, data) => {
    expect(isDraftMessage(data)).toBe(false);
  });
});

describe('isOwnRule', () => {
  it.each(['pages', 'props', 'read', 'param'])('knows %s', (rule) => {
    expect(isOwnRule(rule)).toBe(true);
  });

  it.each([
    'Props',
    'param ',
    '',
    'later-rule',
    'constructor',
    'toString',
    '__proto__',
    undefined,
    null,
    7,
  ])('does not know %j', (rule) => {
    expect(isOwnRule(rule)).toBe(false);
  });
});

describe('isPageMessage', () => {
  it.each([
    { type: 'preview:ready', path: '/blog' },
    { type: 'preview:missing', path: '/blgo' },
    { type: 'preview:failed', path: '/blog' },
    { type: 'preview:failed', path: '/blog', message: 'boom' },
    {
      type: 'preview:rendered',
      path: '/blog',
      documents: ['blog/a'],
      limits: ['mdx-body'],
      renderMs: 0.3,
    },
    { type: 'preview:error', path: '/blog', status: 500, message: 'x' },
    {
      type: 'preview:error',
      path: '/blog',
      status: 422,
      message: 'x',
      errors: [{ key: 'a/b', path: ['t'], message: 'm' }],
    },
  ])('accepts $type', (message) => {
    expect(isPageMessage(message)).toBe(true);
  });

  it.each([
    { type: 'preview:failed' },
    { type: 'preview:failed', path: 1 },
    { type: 'preview:failed', path: '/blog', message: 1 },
    { type: 'preview:failed', path: '/blog', message: null },
  ])('rejects %j', (message) => {
    expect(isPageMessage(message)).toBe(false);
  });

  it('accepts an answer that echoes its draft id, and one that does not', () => {
    expect(
      isPageMessage({
        type: 'preview:rendered',
        path: '/blog',
        documents: [],
        limits: [],
        renderMs: 1,
        draftId: 4,
      }),
    ).toBe(true);
    expect(
      isPageMessage({
        type: 'preview:error',
        path: '/blog',
        status: 500,
        message: 'x',
        draftId: 4,
      }),
    ).toBe(true);
    expect(
      isPageMessage({
        type: 'preview:error',
        path: '/blog',
        status: 500,
        message: 'x',
      }),
    ).toBe(true);
  });

  it.each([
    [
      'a rendered answer whose draft id is not a number',
      {
        type: 'preview:rendered',
        path: '/',
        documents: [],
        limits: [],
        renderMs: 1,
        draftId: '4',
      },
    ],
    [
      'an error answer whose draft id is not a number',
      {
        type: 'preview:error',
        path: '/',
        status: 500,
        message: 'x',
        draftId: null,
      },
    ],
  ])('rejects %s', (_, message) => {
    expect(isPageMessage(message)).toBe(false);
  });

  it('accepts a render from a bundle that sends no placeholders, as an editor of this version reads it', () => {
    expect(
      isPageMessage({
        type: 'preview:rendered',
        path: '/blog',
        documents: ['blog/a'],
        limits: ['image-placeholder'],
        renderMs: 1,
      }),
    ).toBe(true);
  });

  it('accepts a render with placeholders, and ignores a key it does not know: an older editor does not reject it', () => {
    expect(
      isPageMessage({
        type: 'preview:rendered',
        path: '/blog',
        documents: [],
        limits: ['image-placeholder'],
        placeholders: [{ src: '' }],
        someLaterKey: { anything: true },
        renderMs: 1,
      }),
    ).toBe(true);
  });

  it('accepts a render with its own document and the entries it read by name, and a rule this side does not know', () => {
    const base = {
      type: 'preview:rendered',
      path: '/producto/x',
      documents: ['products/x'],
      limits: [],
      renderMs: 1,
    };
    for (const extra of [
      {},
      { own: { document: 'products/x', rule: 'props' }, named: [] },
      { own: { document: 'products/x', rule: 'read' }, named: ['a/b'] },
      { own: { document: 'products/x', rule: 'later-rule' } },
    ])
      expect(isPageMessage({ ...base, ...extra })).toBe(true);
  });

  it.each([
    ['own as null', { own: null }],
    ['own without a document', { own: { rule: 'props' } }],
    [
      'own whose document is not a string',
      { own: { document: 3, rule: 'props' } },
    ],
    ['own without a rule', { own: { document: 'products/x' } }],
    ['named as a string', { named: 'products/x' }],
    ['named with a key that is not a string', { named: ['products/x', 1] }],
  ])('rejects a render with %s', (_, extra) => {
    expect(
      isPageMessage({
        type: 'preview:rendered',
        path: '/producto/x',
        documents: [],
        limits: [],
        renderMs: 1,
        ...extra,
      }),
    ).toBe(false);
  });

  it.each([
    ['null', null],
    [
      'a draft (wrong direction)',
      { type: 'preview:draft', documents: {}, media: {} },
    ],
    ['ready without a path', { type: 'preview:ready' }],
    ['a v1 ready', { type: 'preview:ready', regions: ['blocks'] }],
    [
      'rendered without documents',
      { type: 'preview:rendered', path: '/', limits: [], renderMs: 1 },
    ],
    [
      'rendered with a null limit',
      {
        type: 'preview:rendered',
        path: '/',
        documents: [],
        limits: [null],
        renderMs: 1,
      },
    ],
    [
      'rendered with a limit that is not a string',
      {
        type: 'preview:rendered',
        path: '/',
        documents: [],
        limits: ['image-placeholder', 7],
        renderMs: 1,
      },
    ],
    [
      'rendered with placeholders that are not a list',
      {
        type: 'preview:rendered',
        path: '/',
        documents: [],
        limits: [],
        placeholders: 'x',
        renderMs: 1,
      },
    ],
    [
      'rendered with a placeholder that has no src',
      {
        type: 'preview:rendered',
        path: '/',
        documents: [],
        limits: [],
        placeholders: [{ url: '/a.png' }],
        renderMs: 1,
      },
    ],
    [
      'rendered without limits',
      { type: 'preview:rendered', path: '/', documents: [], renderMs: 1 },
    ],
    [
      'rendered with a text renderMs',
      {
        type: 'preview:rendered',
        path: '/',
        documents: [],
        limits: [],
        renderMs: 'fast',
      },
    ],
    [
      'an error without status',
      { type: 'preview:error', path: '/', message: 'x' },
    ],
    [
      'an error with errors that is not a list',
      {
        type: 'preview:error',
        path: '/',
        status: 422,
        message: 'x',
        errors: 'no',
      },
    ],
    ['an unknown type', { type: 'pageNavigation', path: '/' }],
  ])('rejects %s', (_, data) => {
    expect(isPageMessage(data)).toBe(false);
  });
});

describe('the editor-side messages', () => {
  it('accepts a click-toggle and a scroll request, and rejects near misses', () => {
    expect(isEditClicksMessage({ type: 'preview:edit-clicks', on: true })).toBe(
      true,
    );
    expect(
      isEditClicksMessage({ type: 'preview:edit-clicks', on: false }),
    ).toBe(true);
    expect(
      isEditClicksMessage({ type: 'preview:edit-clicks', on: 'yes' }),
    ).toBe(false);
    expect(
      isEditClicksMessage({ type: 'preview:draft', documents: {}, media: {} }),
    ).toBe(false);
    expect(
      isScrollToMessage({
        type: 'preview:scroll-to',
        requestId: 3,
        document: 'blog/blog-1',
        path: ['title'],
      }),
    ).toBe(true);
    expect(
      isScrollToMessage({
        type: 'preview:scroll-to',
        requestId: 3,
        document: 'landing/product',
        path: ['blocks', 2, 'title'],
      }),
    ).toBe(true);
    expect(
      isScrollToMessage({
        type: 'preview:scroll-to',
        requestId: '3',
        document: 'blog/blog-1',
        path: ['title'],
      }),
    ).toBe(false);
    expect(
      isScrollToMessage({
        type: 'preview:scroll-to',
        requestId: 3,
        document: 'blog/blog-1',
        path: 'title',
      }),
    ).toBe(false);
    expect(
      isScrollToMessage({
        type: 'preview:scroll-to',
        requestId: 3,
        document: 'blog/blog-1',
        path: [{ key: 'title' }],
      }),
    ).toBe(false);
    const scrollTo = {
      type: 'preview:scroll-to',
      requestId: 3,
      document: 'blog/blog-1',
      path: ['title'],
    };
    expect(isScrollToMessage(scrollTo)).toBe(true);
    expect(isScrollToMessage({ ...scrollTo, ifAway: true })).toBe(true);
    expect(isScrollToMessage({ ...scrollTo, ifAway: 'yes' })).toBe(false);
  });

  it('isEditorMessage accepts the draft, the toggle and the scroll request', () => {
    expect(
      isEditorMessage({ type: 'preview:draft', documents: {}, media: {} }),
    ).toBe(true);
    expect(isEditorMessage({ type: 'preview:edit-clicks', on: true })).toBe(
      true,
    );
    expect(
      isEditorMessage({
        type: 'preview:scroll-to',
        requestId: 1,
        document: 'a/b',
        path: ['x'],
      }),
    ).toBe(true);
    expect(isEditorMessage({ type: 'preview:ready', path: '/' })).toBe(false);
  });

  const mark = { type: 'preview:highlight', document: 'a/b', path: ['x'] };
  const moved = { ...mark, kind: 'moved', from: ['y', 0], draftId: 2 };

  it.each([
    { type: 'preview:highlight', kind: 'none' },
    { ...mark, kind: 'editing' },
    { ...mark, kind: 'editing', tag: 'Ancla: por-que' },
    { ...mark, kind: 'editing', tag: '' },
    { ...mark, kind: 'editing', tag: 'Ancla', hidden: 'hidden' },
    { type: 'preview:fields', document: 'a/b' },
    moved,
    { type: 'preview:probe-options', options: {} },
    { type: 'preview:probe-options', options: { json: false } },
    {
      type: 'preview:probe-options',
      options: { exclude: { 'a/b': [['x'], ['y', 0]] } },
    },
  ])('isEditorMessage accepts %j', (message) => {
    expect(isEditorMessage(message)).toBe(true);
  });

  it.each([
    { ...mark, kind: 'moved-to' },
    { type: 'preview:highlight', kind: 'editing' },
    { ...mark, kind: 'editing', document: 1 },
    { ...mark, kind: 'editing', tag: 1 },
    { ...mark, kind: 'editing', tag: null },
    { ...mark, kind: 'changed', path: 'x' },
    { ...moved, from: undefined },
    { ...moved, from: [null] },
    { ...moved, draftId: undefined },
    { ...moved, draftId: '2' },
    { type: 'preview:probe-options' },
    { type: 'preview:probe-options', options: true },
    { type: 'preview:probe-options', options: { json: true } },
    { type: 'preview:probe-options', options: { exclude: [] } },
    { type: 'preview:probe-options', options: { exclude: { 'a/b': ['x'] } } },
    { ...mark, kind: 'editing', hidden: 1 },
    { type: 'preview:scroll-to', requestId: 1, document: 'a/b', path: 'x' },
    { type: 'preview:fields' },
    { type: 'preview:fields', document: 1 },
  ])('isEditorMessage rejects %j', (message) => {
    expect(isEditorMessage(message)).toBe(false);
  });

  it('isProbeOptions refuses an unknown option and too many excluded fields', () => {
    const paths = (count: number) =>
      Array.from({ length: count }, (_, index) => ['tags', index]);
    expect(isProbeOptions({})).toBe(true);
    expect(isProbeOptions({ json: false, other: 1 })).toBe(false);
    expect(
      isProbeOptions({
        exclude: { 'a/b': paths(PROBE_EXCLUDE_CAP - 1), 'a/c': paths(1) },
      }),
    ).toBe(true);
    expect(
      isProbeOptions({
        exclude: { 'a/b': paths(PROBE_EXCLUDE_CAP), 'a/c': paths(1) },
      }),
    ).toBe(false);
  });

  it('isProbeOptionsMessage accepts only its own type', () => {
    expect(
      isProbeOptionsMessage({ type: 'preview:probe-options', options: {} }),
    ).toBe(true);
    expect(isProbeOptionsMessage({ type: 'preview:shown', options: {} })).toBe(
      false,
    );
  });
});

describe('the click-to-field page messages', () => {
  it.each([
    {
      type: 'preview:click',
      text: 'Read More',
      tag: 'A',
      x: 10,
      y: 20.5,
      target: 'text',
    },
    {
      type: 'preview:click',
      document: 'blog/blog-1',
      path: ['title'],
      text: 'A title',
      tag: 'H2',
      x: 0,
      y: -1,
      target: 'image',
      offset: 0,
      href: '/blog#top',
      mark: 'blog/a#title',
      near: [
        { document: 'pages/home', path: ['sections', 0] },
        { mark: 'data:menu#main' },
      ],
      others: [[], [{ document: 'pages/home', path: [] }]],
    },
    {
      type: 'preview:click',
      text: 'Read more',
      tag: 'A',
      x: 10,
      y: 20,
      target: 'text',
      whole: true,
    },
    {
      type: 'preview:hover',
      document: 'blog/blog-1',
      path: ['body'],
      text: 'Read more',
      target: 'text',
      whole: true,
    },
    {
      type: 'preview:scroll-result',
      requestId: 3,
      found: 'yes',
    },
    {
      type: 'preview:scroll-result',
      requestId: 3,
      found: 'hidden',
    },
    {
      type: 'preview:scroll-result',
      requestId: 3,
      found: 'no',
    },
    {
      type: 'preview:shown',
      path: '/blog/blog-1',
      documents: {
        'blog/blog-1': {
          body: [['title'], ['body']],
          head: [['meta_title']],
          allocated: [['title'], ['body'], ['meta_title']],
        },
      },
      complete: true,
    },
    { type: 'preview:scroll-result', requestId: 3, found: 'yes' },
    { type: 'preview:scroll-result', requestId: 3, found: 'hidden' },
    {
      type: 'preview:scroll-result',
      requestId: 3,
      found: 'hidden',
      size: true,
    },
    { type: 'preview:key', key: 's', mod: true, shift: false, alt: false },
    {
      type: 'preview:shown',
      path: '/blog',
      documents: {
        'blog/a': {
          body: [],
          head: [],
          own: [[], ['title']],
          parts: [[]],
          unsure: [],
          skipped: [['tags', 0]],
          landmarks: { header: [['title']], footer: [] },
        },
      },
      options: { json: false, exclude: { 'blog/a': [['tags', 0]] } },
      complete: true,
    },
  ])('accepts $type', (message) => {
    expect(isPageMessage(message)).toBe(true);
  });

  const click = {
    type: 'preview:click',
    text: 'x',
    tag: 'A',
    x: 1,
    y: 2,
    target: 'other',
  };
  const key = {
    type: 'preview:key',
    key: 's',
    mod: false,
    shift: false,
    alt: false,
  };
  const shownEntry = (entry: object) => ({
    type: 'preview:shown',
    path: '/',
    documents: { 'a/b': { body: [], head: [], ...entry } },
    complete: true,
  });

  it.each([
    [{ ...click, x: undefined }],
    [{ ...click, x: '1' }],
    [{ ...click, x: Number.NaN }],
    [{ ...click, y: undefined }],
    [{ ...click, y: Number.POSITIVE_INFINITY }],
    [{ ...click, target: undefined }],
    [{ ...click, target: 'video' }],
    [{ ...click, offset: 1.5 }],
    [{ ...click, offset: '1' }],
    [{ ...click, offset: -1 }],
    [{ ...click, href: 1 }],
    [{ ...click, href: null }],
    [{ ...click, mark: 1 }],
    [{ ...click, mark: null }],
    [{ ...click, whole: false }],
    [{ ...click, whole: 'yes' }],
    [{ ...click, whole: null }],
    [{ type: 'preview:hover', document: 'a/b', path: [], whole: 1 }],
    [{ ...click, near: {} }],
    [{ ...click, near: [null] }],
    [{ ...click, near: [{}] }],
    [{ ...click, near: [{ mark: 1 }] }],
    [{ ...click, near: [{ document: 'a/b' }] }],
    [{ ...click, near: [{ path: ['title'] }] }],
    [{ ...click, near: [{ document: 'a/b', path: ['title'] }, 'x'] }],
    [{ ...click, others: 'x' }],
    [{ ...click, others: [{ mark: 'a/b#c' }] }],
    [{ ...click, others: [[], [{ mark: 1 }]] }],
    [{ type: 'preview:scroll-result', requestId: 3, found: 'yes', size: 1 }],
    [{ ...key, key: 1 }],
    [{ ...key, mod: undefined }],
    [{ ...key, shift: 'no' }],
    [{ ...key, alt: 0 }],
    [shownEntry({ own: ['title'] })],
    [shownEntry({ parts: 'title' })],
    [shownEntry({ unsure: [null] })],
    [shownEntry({ skipped: 'title' })],
    [shownEntry({ landmarks: [] })],
    [shownEntry({ landmarks: { main: ['title'] } })],
    [{ ...shownEntry({}), options: { json: true } }],
    [{ ...shownEntry({}), options: null }],
    [{ type: 'preview:click', text: 'x', tag: 4 }],
    [{ type: 'preview:click', document: 1, text: 'x', tag: 'A' }],
    [
      {
        type: 'preview:click',
        document: 'a/b',
        path: [null],
        text: 'x',
        tag: 'A',
      },
    ],
    [{ type: 'preview:scroll-result', requestId: 3, found: 'maybe' }],
    [{ type: 'preview:scroll-result', requestId: '3', found: 'yes' }],
    [
      {
        type: 'preview:shown',
        path: '/',
        documents: { 'a/b': { body: ['title'], head: [] } },
        complete: true,
      },
    ],
    [{ type: 'preview:shown', path: '/', documents: {}, complete: 'yes' }],
    [
      {
        type: 'preview:shown',
        path: '/',
        documents: {},
        complete: true,
        draftId: '3',
      },
    ],
    [
      {
        type: 'preview:shown',
        path: '/',
        documents: {},
        complete: true,
        draftId: null,
      },
    ],
    [
      {
        type: 'preview:shown',
        path: '/',
        documents: { 'a/b': { body: [], head: [], allocated: [null] } },
        complete: true,
      },
    ],
  ])('rejects %j', (message) => {
    expect(isPageMessage(message)).toBe(false);
  });

  it('accepts a shown answer with the draft id of its render, and one without', () => {
    const shown = {
      type: 'preview:shown',
      path: '/blog',
      documents: {},
      complete: true,
    };
    expect(isPageMessage({ ...shown, draftId: 0 })).toBe(true);
    expect(isPageMessage({ ...shown, draftId: 7 })).toBe(true);
    expect(isPageMessage(shown)).toBe(true);
  });

  it('accepts a rendered answer with collections, and one without', () => {
    expect(
      isPageMessage({
        type: 'preview:rendered',
        path: '/blog',
        documents: ['blog/a'],
        limits: [],
        collections: ['blog'],
        renderMs: 1,
      }),
    ).toBe(true);
    expect(
      isPageMessage({
        type: 'preview:rendered',
        path: '/blog',
        documents: [],
        limits: [],
        renderMs: 1,
      }),
    ).toBe(true);
    expect(
      isPageMessage({
        type: 'preview:rendered',
        path: '/blog',
        documents: [],
        limits: [],
        collections: [1],
        renderMs: 1,
      }),
    ).toBe(false);
  });
});

describe('protocol version', () => {
  it('the guards accept a message with or without protocol', () => {
    expect(
      isDraftMessage({
        type: 'preview:draft',
        protocol: PROTOCOL_VERSION,
        documents: {},
        media: {},
      }),
    ).toBe(true);
    expect(
      isDraftMessage({ type: 'preview:draft', documents: {}, media: {} }),
    ).toBe(true);
    expect(
      isPageMessage({ type: 'preview:ready', path: '/', protocol: 1 }),
    ).toBe(true);
    expect(isPageMessage({ type: 'preview:ready', path: '/' })).toBe(true);
  });

  it('accepts the current protocol version', () => {
    expect(protocolMismatch({ protocol: PROTOCOL_VERSION })).toBeNull();
  });

  it.each([
    ['a different version', { protocol: 1 }, '1'],
    ['a missing version', {}, 'none'],
    ['a non-string version', { protocol: false }, 'false'],
    ['an empty version', { protocol: '' }, ''],
  ])('reports %s as a mismatch', (_case, message, sent) => {
    expect(protocolMismatch(message)).toBe(
      `protocol mismatch: this side speaks ${PROTOCOL_VERSION}, the other sent ${sent}; rebuild the preview bundle or update the editor`,
    );
  });
});

describe('keyPressOf', () => {
  it.each([
    [false, false, false],
    [true, false, true],
    [false, true, true],
    [true, true, false],
  ])('reads Ctrl %s and Command %s as mod %s', (ctrlKey, metaKey, mod) => {
    expect(
      keyPressOf({
        key: 's',
        ctrlKey,
        metaKey,
        altKey: false,
        shiftKey: false,
      }),
    ).toStrictEqual({ key: 's', mod, shift: false, alt: false });
  });

  it.each([
    [true, false],
    [false, true],
  ])('keeps Shift %s and Alt %s apart', (shiftKey, altKey) => {
    expect(
      keyPressOf({
        key: '\\',
        ctrlKey: true,
        metaKey: false,
        altKey,
        shiftKey,
      }),
    ).toStrictEqual({ key: '\\', mod: true, shift: shiftKey, alt: altKey });
  });
});

describe('shortcutOf', () => {
  const press = (key: string) => ({
    key,
    mod: true,
    shift: false,
    alt: false,
  });

  it.each([
    ['s', 'save'],
    ['S', 'save'],
    ['\\', 'panel'],
  ])('reads %j with Ctrl or Command as %s', (key, expected) => {
    expect(shortcutOf(press(key))).toBe(expected);
  });

  it.each(['a', '/', '|', 'ss', '', 'Control', 'constructor', '__proto__'])(
    'reads %j with Ctrl or Command as nothing',
    (key) => {
      expect(shortcutOf(press(key))).toBeUndefined();
    },
  );

  it.each(['s', '\\'])(
    'reads %j as nothing without the modifier, and with Shift or Alt (AltGr)',
    (key) => {
      expect(shortcutOf({ ...press(key), mod: false })).toBeUndefined();
      expect(shortcutOf({ ...press(key), shift: true })).toBeUndefined();
      expect(shortcutOf({ ...press(key), alt: true })).toBeUndefined();
    },
  );
});

describe('the chosen document of a mark', () => {
  it('is an optional text', () => {
    const highlight = {
      type: 'preview:highlight',
      kind: 'editing',
      document: 'page/home',
      path: ['product'],
    };
    expect(isEditorMessage(highlight)).toBe(true);
    expect(isEditorMessage({ ...highlight, chosen: 'products/a' })).toBe(true);
    expect(isEditorMessage({ ...highlight, chosen: 1 })).toBe(false);
  });
});

describe('the answer for a field', () => {
  const shown = {
    body: [['title'], ['lost'], ['blocks', 4, 'lost']],
    head: [
      ['seo', 'title'],
      ['data', 'description'],
    ],
    allocated: [
      ['title'],
      ['lost'],
      ['seo', 'title'],
      ['seo', 'image'],
      ['data', 'code'],
      ['data', 'description'],
      ['blocks', 0, 'icon'],
      ['blocks', 1, 'icon'],
      ['blocks', 2, 'title'],
      ['blocks', 4, 'title'],
      ['blocks', 4, 'lost'],
      ['code'],
    ],
    own: [['title'], ['blocks'], ['blocks', 0], ['blocks', 4, 'name']],
    parts: [['blocks'], ['blocks', 0]],
    unsure: [['blocks', 1]],
  };

  it.each([
    ['an element shows it', ['title'], 'own'],
    ['an element stands for the item', ['blocks', 0], 'own'],
    ['its item stands for it', ['blocks', 0, 'icon'], 'near'],
    ['the list stands for an item it does not show', ['blocks', 2], 'near'],
    [
      'it has a token, in an item of which the page shows nothing',
      ['blocks', 2, 'title'],
      undefined,
    ],
    [
      'it has a token, in an item that shows and does not stand for it',
      ['blocks', 4, 'title'],
      'absent',
    ],
    [
      'its position no longer holds, in an item that shows and does not stand for it',
      ['blocks', 4, 'lost'],
      undefined,
    ],
    [
      'it is an item of a list in an item that shows',
      ['blocks', 0, 'links', 3],
      'near',
    ],
    [
      'it is an item of a list in an item that the page does not show',
      ['blocks', 2, 'links', 0],
      undefined,
    ],
    ['the item around it is not sure', ['blocks', 1, 'icon'], undefined],
    ['it is in the head only', ['seo', 'title'], 'head'],
    ['it has a token that the page shows nowhere', ['code'], 'absent'],
    ['it has no token', ['switch'], undefined],
    ['its position no longer holds', ['lost'], undefined],
    ['a field of its group is in the head', ['seo', 'image'], undefined],
  ])('when %s, is for %j: %s', (_name, path, step) => {
    expect(stepOf(shown, path)).toBe(step);
  });

  it('takes the root of a Markdown frontmatter for no group', () => {
    expect(stepOf(shown, ['data', 'code'], 1)).toBe('absent');
    expect(stepOf(shown, ['data', 'code'])).toBeUndefined();
    expect(stepOf(shown, ['seo', 'image'], 1)).toBe('absent');
  });

  it('is not known without the lists, as from a page that was not asked', () => {
    const { own: _, ...rest } = shown;
    expect(stepOf(rest, ['title'])).toBeUndefined();
    expect(stepOf({ body: [], head: [], own: [] }, ['a'])).toBeUndefined();
  });
});

describe('the hover messages', () => {
  const name = {
    type: 'preview:hover-name',
    document: 'blog/a',
    path: ['links', 0, 'name'],
    name: 'Name',
  };
  const hover = {
    type: 'preview:hover',
    document: 'blog/a',
    path: ['body'],
    text: 'x',
    target: 'text',
    mark: 'blog/a',
  };

  it('accepts the name the editor answers with', () => {
    expect(isHoverNameMessage(name)).toBe(true);
    expect(isEditorMessage(name)).toBe(true);
  });

  it.each([
    null,
    { ...name, type: 'preview:hover' },
    { ...name, document: 1 },
    { ...name, path: 'title' },
    { ...name, path: [null] },
    { ...name, name: undefined },
  ])('refuses %j as a name', (message) => {
    expect(isHoverNameMessage(message)).toBe(false);
  });

  it('accepts a hover, with or without the text and the mark', () => {
    expect(isPageMessage(hover)).toBe(true);
    expect(
      isPageMessage({ type: 'preview:hover', document: 'a', path: [] }),
    ).toBe(true);
  });

  it.each([
    { ...hover, target: 'button' },
    { ...hover, document: undefined },
    { ...hover, path: undefined },
    { ...hover, path: [{}] },
    { ...hover, text: 1 },
    { ...hover, mark: 1 },
  ])('refuses %j as a hover', (message) => {
    expect(isPageMessage(message)).toBe(false);
  });
});
