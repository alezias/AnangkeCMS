import { describe, expect, it } from 'vitest';
import { en } from './en.ts';
import { es } from './es.ts';
import type { Strings } from './strings.ts';

/** The keys of `Strings` whose value is a function. */
type FunctionKey = {
  [K in keyof Strings]: Strings[K] extends (...args: never[]) => string
    ? K
    : never;
}[keyof Strings];

/** The arguments a member is called with, and the parts of each result that must be in it (by default, each argument). */
interface Probe<K extends FunctionKey> {
  readonly args: Parameters<Strings[K]>;
  readonly shows?: readonly string[];
}

/** A probe for every function member, with arguments of its real kinds. Each text and number is one no other probe uses, so
 *  a result that drops an argument, or shows another, is caught. TypeScript refuses a member without a probe. */
const PROBES: { readonly [K in FunctionKey]: Probe<K> } = {
  sharedGroup: { args: [39] },
  metadataGroup: { args: [38] },
  collectionLine: { args: ['col-line-probe', 41] },
  openCollection: { args: ['col-open-probe'] },
  unsavedGroup: { args: [44] },
  contentLoadFailed: { args: ['col-load-probe'] },
  backToList: { args: ['tab-probe'] },
  contentMatches: { args: [3] },
  contentNoMatches: { args: ['query-probe'] },
  newDocumentId: { args: ['id-probe'] },
  duplicatePage: { args: ['copy-row-probe'] },
  copyOf: { args: ['copy-name-probe'] },
  newPageAddress: { args: ['/probe-address'] },
  newPageFillIn: { args: ['probe-fields'] },
  deleteDocument: { args: ['delete-label-probe'] },
  confirmDelete: { args: ['blog/delete-probe'] },
  confirmDeleteNew: { args: ['unsaved-delete-probe'] },
  deleteInUse: { args: ['in-use-probe'] },
  placesMore: { args: [47], shows: ['47'] },
  breadcrumbItem: { args: [41] },
  conflictFields: { args: ['conflict-name-probe'] },
  otherVersion: { args: ['other-version-probe'] },
  itemTitle: { args: [43] },
  toFillIn: { args: [51] },
  newTag: { args: ['tag-probe'] },
  newLine: { args: ['line-probe', 61] },
  listRange: { args: [52, 53] },
  seeAtSize: { args: ['size-probe'] },
  exactly: { args: [54] },
  atLeast: { args: [55] },
  atMost: { args: [56] },
  characters: { args: ['limit-probe'] },
  moreThan: { args: [57] },
  lessThan: { args: [58] },
  listFull: { args: [59], shows: ['59'] },
  savedToo: { args: [['saved-a-probe', 'saved-b-probe']] },
  nodeFailed: { args: ['node-line-probe'] },
  notCmsOrigin: { args: ['http://cms.localhost:4400/'] },
  renderFailed: { args: ['/failed-probe', 'render-text-probe'] },
  renderWarning: { args: ['/warning-probe'] },
  renderWorkerFailed: { args: ['worker-line-probe'] },
  requestAnswerFailed: { args: ['request-text-probe'] },
  publishRetryDrafts: { args: ['retry-button-probe'] },
  warningFallback: { args: ['warning-code-probe'] },
  documentExists: { args: ['blog/exists-probe'] },
  referenceMissingIssue: { args: ['blog/missing-probe'] },
  saveFixedCollection: { args: ['pages/fixed-probe'] },
  newDocumentFixed: { args: ['fixed-list-probe'] },
  documentDeleted: { args: ['blog/deleted-probe'] },
  referencedByDeveloper: { args: ['blog/dev-probe', ['blog/r1', 'blog/r2']] },
  referencedBySave: { args: ['blog/save-probe', ['blog/r3', 'blog/r4']] },
  referencedByPublish: { args: ['blog/pub-probe', ['blog/r5', 'blog/r6']] },
  referencedByDelete: { args: ['blog/del-probe', ['blog/r7', 'blog/r8']] },
  saveHttpFailed: { args: [418, 'save-http-probe'] },
  publishHttpFailed: { args: [419, 'pub-http-probe'] },
  publishDone: { args: ['commit-probe'] },
  publishedAt: {
    args: [new Date(2026, 11, 6, 10, 5, 9).toISOString()],
    shows: ['10:05'],
  },
  publishOverwrote: { args: ['blog/over-probe', 'over-commit-probe'] },
  publishRenamed: { args: ['blog/rename-probe', 'from-probe', 'to-probe'] },
  publishMoreNames: { args: [62] },
  publishSiteSays: { args: ['site-says-probe'] },
  buildFailed: { args: ['build-line-probe'] },
  shownOnSite: { args: [true], shows: [] },
  hiddenOnSite: { args: [true], shows: [] },
  synced: { args: ['2026-12-06T10:05:09Z', 'UTC'], shows: ['10:05:09'] },
  syncedMinutes: { args: ['2026-12-06T10:05:09Z', 'UTC'], shows: ['10:05'] },
  syncFailed: { args: ['sync-line-probe'] },
  documentFailed: { args: ['document-text-probe'] },
  fieldPathLabel: { args: [['label-a-probe', 'label-b-probe']] },
  invalidJson: { args: ['json-text-probe'] },
  undoChangeIn: { args: ['label-probe'] },
  moveUpItem: { args: [43] },
  moveDownItem: { args: [44] },
  removeItemAt: { args: [45] },
  addBlock: { args: ['add-type-probe'] },
  addListItem: { args: ['list-label-probe'] },
  addTitledItem: { args: ['item-title-probe'] },
  blockType: { args: ['block-type-probe'] },
  documentUnreadable: { args: ['unreadable-probe'] },
  rootFallbackNote: { args: ['discriminator-probe'] },
  thumbnailOf: { args: ['/thumb-probe.png'] },
  openExternalNamed: { args: ['host-probe.example'] },
  imagesFailed: { args: ['images-text-probe'] },
  noMatchingImages: { args: ['images-query-probe'] },
  listTruncated: { args: [5001] },
  showingRange: { args: [46, 47, 48] },
  pageOfPages: { args: [6, 9] },
  pendingImage: { args: ['pending-probe.png'] },
  imageUploadFailed: { args: ['upload-text-probe'] },
  choicesFailed: { args: ['choices-text-probe'] },
  saveWithCount: { args: [51] },
  savedGroup: { args: [53] },
  discardNamed: { args: ['discard-name-probe'] },
  askDiscardOne: { args: ['ask-name-probe'] },
  askDiscardAll: { args: [54] },
  publishWithCount: { args: [55] },
  productVersion: { args: ['9.8.7-probe'] },
  undoNamed: { args: ['undo-name-probe'] },
  askUndoChanged: { args: ['undo-changed-probe'] },
  askUndoNew: { args: ['undo-new-probe'] },
  askUndoDeleted: { args: ['undo-deleted-probe'] },
  askUndoAll: { args: [56] },
  undoUnreadable: { args: ['undo-unreadable-probe'] },
  referencedByUndo: { args: ['blog/undo-probe', ['blog/r9', 'blog/r10']] },
  referencedByDeletedUndo: { args: ['blog/undo-probe', 'authors/undo-probe'] },
};

/** The parts each probe's result must show: its own list, or every text and number of its arguments. */
function shownBy(probe: Probe<FunctionKey>): string[] {
  return [...(probe.shows ?? probe.args.flat().map((value) => String(value)))];
}

/** The keys of a language, with each nested table's keys as `table.key`, sorted. */
function keysOf(strings: Strings): string[] {
  return Object.entries(strings)
    .flatMap(([key, value]) =>
      typeof value === 'object' && value !== null
        ? Object.keys(value).map((inner) => `${key}.${inner}`)
        : [key],
    )
    .sort();
}

/** The kind of each key: a text, a function (with its number of arguments) or a table. */
function kindsOf(strings: Strings): Record<string, string> {
  return Object.fromEntries(
    Object.entries(strings).map(([key, value]) => [
      key,
      typeof value === 'function' ? `function/${value.length}` : typeof value,
    ]),
  );
}

describe('es: the words of a refused upload, exactly', () => {
  it('has the Spanish reason of each refusal', () => {
    expect(es.imageTypeRefused).toBe(
      'Usa una imagen PNG, JPEG, WebP, AVIF o GIF.',
    );
    expect(es.imageSizeRefused).toBe(
      'La imagen pesa más de 10 MB. Usa una más ligera.',
    );
    expect(es.imageUnreadable).toBe(
      'El archivo no es una imagen que se pueda leer.',
    );
  });
});

describe('es, against en', () => {
  it('has every key of en, and no key en does not have', () => {
    const english = keysOf(en);
    const spanish = keysOf(es);
    expect(english.filter((key) => !spanish.includes(key))).toStrictEqual([]);
    expect(spanish.filter((key) => !english.includes(key))).toStrictEqual([]);
    expect(spanish).toStrictEqual(english);
  });

  it('has the same kind of value for each key, and a function takes the same arguments', () => {
    expect(kindsOf(es)).toStrictEqual(kindsOf(en));
  });

  it('has a Spanish text for every plain key, none of them empty', () => {
    for (const [key, value] of Object.entries(es)) {
      if (typeof value === 'string')
        expect([key, value.length > 0]).toStrictEqual([key, true]);
    }
  });
});

describe.each([
  ['en', en],
  ['es', es],
] as const)('every text with an argument of %s', (_name, strings) => {
  it('has a probe for each function member, and no probe for another key', () => {
    const members = Object.entries(strings)
      .filter(([, value]) => typeof value === 'function')
      .map(([key]) => key)
      .sort();
    expect(members).toStrictEqual(Object.keys(PROBES).sort());
  });

  it.each(Object.entries(PROBES) as [FunctionKey, Probe<FunctionKey>][])(
    'writes %s with each of its arguments in it',
    (key, probe) => {
      const member = strings[key] as (...args: unknown[]) => unknown;
      const text = member(...probe.args);
      expect(typeof text).toBe('string');
      expect((text as string).length).toBeGreaterThan(
        shownBy(probe).join('').length,
      );
      expect(
        shownBy(probe).filter((part) => !(text as string).includes(part)),
      ).toStrictEqual([]);
    },
  );

  it('writes each member differently from every other, for the same probes', () => {
    const texts = (
      Object.entries(PROBES) as [FunctionKey, Probe<FunctionKey>][]
    ).map(([key, probe]) =>
      (strings[key] as (...args: unknown[]) => string)(...probe.args),
    );
    expect(new Set(texts).size).toBe(texts.length);
  });
});

describe('the server and publish messages that were reworded, in Spanish', () => {
  it('writes them exactly', () => {
    expect(es.requestFailed).toBe('No se pudo conectar con el servidor.');
    expect(es.requestAnswerFailed('no')).toBe(
      'El servidor respondió con un error: no',
    );
    expect(es.saveNetworkFailed).toBe(
      'No se pudo conectar con el servidor. Recarga antes de volver a guardar.',
    );
    expect(es.publishNetworkFailed).toBe(
      'No se pudo conectar con el servidor. Recarga antes de volver a publicar.',
    );
    expect(es.publishNothing).toBe('No hay nada que publicar.');
    expect(es.publishOverwrote('blog/a', 'abc1234')).toBe(
      'Tu versión de blog/a reemplazó un cambio hecho en otra parte (abc1234).',
    );
    expect(es.publishCheckNewOrDeleted).toBe(
      'No se publicó. Revisa primero lo nuevo o borrado:',
    );
    expect(es.publishMoreNames(2)).toBe('y 2 más');
    expect(es.publishSiteSays('boom')).toBe('El sitio dice: boom');
    expect(es.publishBuildCheckSkipped).toBe(
      'El sitio tiene un error, y tus cambios podrían no verse hasta que se corrija. Avisa a quien desarrolla el sitio.',
    );
    expect(es.publishUpstreamChanged).toBe(
      'El código del sitio cambió mientras se publicaba, así que no se publicó nada. Tus cambios guardados se conservan. Inténtalo de nuevo.',
    );
  });
});

/** The plain texts of a language: its texts, and the texts inside its tables. Functions are left to their probes. */
function plainTextsOf(value: unknown): string[] {
  if (typeof value === 'string') return [value];
  if (typeof value === 'object' && value !== null)
    return Object.values(value).flatMap(plainTextsOf);
  return [];
}

describe.each([
  ['en', en],
  ['es', es],
] as const)('the words for unsaved work in %s', (_name, strings) => {
  it('has no "draft" or "borrador" in any text, the texts with an argument included', () => {
    const texts = [
      ...plainTextsOf(strings),
      ...(Object.entries(PROBES) as [FunctionKey, Probe<FunctionKey>][]).map(
        ([key, probe]) =>
          (strings[key] as (...args: unknown[]) => string)(...probe.args),
      ),
    ];
    expect(texts.filter((text) => /draft|borrador/i.test(text))).toStrictEqual(
      [],
    );
  });
});

describe('es', () => {
  it('says the number of matches with the singular for one, in the Spanish number form', () => {
    expect(es.contentMatches(1)).toBe('1 documento coincide.');
    expect(es.contentMatches(2)).toBe('2 documentos coinciden.');
    expect(es.contentMatches(12345)).toBe('12.345 documentos coinciden.');
    expect(es.contentMatches(0)).toBe('0 documentos coinciden.');
    expect(es.contentMatches(1000000)).toBe('1.000.000 documentos coinciden.');
    expect(es.contentMatches(1.5)).toBe('1,5 documentos coinciden.');
  });

  it('says Save with the number of changed documents', () => {
    expect(es.saveWithCount(3)).toBe('Guardar (3)');
    expect(es.saveWithCount(12345)).toBe('Guardar (12.345)');
  });

  it('has the texts of the unsaved-changes marks and of Discard changes, exactly', () => {
    expect(es.changedMark).toBe('cambios sin guardar');
    expect(es.publishNeedsRestore).toBe(
      'Espera mientras se restauran tus cambios sin guardar.',
    );
    expect(es.publishNeedsConflicts).toBe(
      'Resuelve los cambios en conflicto para publicar.',
    );
    expect(es.draftsNotKept).toBe(
      'Los cambios sin guardar no se están conservando en este navegador.',
    );
    expect(es.missingDrafts).toBe(
      'Cambios sin guardar de documentos que ya no existen',
    );
    expect(es.retryDrafts).toBe('Volver a cargar los cambios sin guardar');
    expect(es.publishRetryDrafts(es.retryDrafts)).toBe(
      'Para continuar, pulsa "Volver a cargar los cambios sin guardar", más arriba.',
    );
    expect(es.previewNotAnswering).toBe(
      'La vista previa no responde. Prueba con Recargar vista previa.',
    );
    expect(es.draftChanged).toBe(
      'Este documento cambió desde que empezaste a editarlo.',
    );
    expect(es.discardChanges).toBe('Descartar cambios');
    expect(es.discardedLine).toBe('Cambios descartados.');
    expect(es.undoing).toBe('Deshaciendo…');
    expect(es.calculatedBySite).toBe(
      'No se edita aquí: el sitio lo pone solo.',
    );
    expect(es.undoDiscard).toBe('Deshacer');
  });

  it('has the texts of the page name, the page groups and the shared-document note, exactly', () => {
    expect(es.homeName).toBe('Inicio');
    expect(es.thisPage).toBe('Esta página');
    expect(es.sharedGroup(11)).toBe('Compartido en todo el sitio: 11');
    expect(es.collectionLine('Productos', 108)).toBe('Productos (108)');
    expect(es.openCollection('Productos')).toBe(
      'Abrir Productos en Todo el contenido',
    );
    expect(es.placeNames).toStrictEqual({
      header: 'encabezado',
      nav: 'navegación',
      main: 'contenido',
      aside: 'lateral',
      footer: 'pie',
    });
    expect(es.unsavedGroup(2)).toBe('Cambios sin guardar (2)');
    expect(es.unsavedGroup(12345)).toBe('Cambios sin guardar (12.345)');
    expect(es.sharedChip).toBe('También se usa en otras páginas');
  });

  it('has the texts of the two drawers, exactly', () => {
    expect(es.savedGroup(2)).toBe('Guardados, sin publicar (2)');
    expect(es.savedGroup(12345)).toBe('Guardados, sin publicar (12.345)');
    expect(es.publishWithCount(12345)).toBe('Publicar (12.345)');
    expect(es.noUnsaved).toBe('No hay cambios sin guardar');
    expect(es.nothingToPublish).toBe('No hay nada por publicar');
    expect(es.lookingForSaved).toBe('Buscando cambios guardados…');
    expect(es.overwrittenLine).toBe(
      'También cambió en otra parte. Al publicar, tu versión reemplazará ese cambio.',
    );
    expect(es.restoringUnsaved).toBe('Recuperando tus cambios sin guardar…');
    expect(es.unsavedNotRestored).toBe(
      'No se pudieron recuperar tus cambios sin guardar.',
    );
    expect(es.discardAll).toBe('Descartar todo');
    expect(es.discardNamed('Menú')).toBe('Descartar: Menú');
    expect(es.askDiscardOne('Menú')).toBe(
      '¿Descartar los cambios sin guardar de Menú? Esto no se podrá deshacer.',
    );
    expect(es.askDiscardAll(1)).toBe(
      '¿Descartar los cambios sin guardar de 1 documento? Esto no se podrá deshacer.',
    );
    expect(es.askDiscardAll(12345)).toBe(
      '¿Descartar los cambios sin guardar de 12.345 documentos? Esto no se podrá deshacer.',
    );
    expect(es.sharedAlsoUsed).toBe('También se usan en otras páginas.');
  });

  it('has the texts of the undo questions and their lines, exactly', () => {
    expect(es.undoNamed('Menú')).toBe('Deshacer: Menú');
    expect(es.undoAll).toBe('Deshacer todo');
    expect(es.askUndoChanged('Menú')).toBe(
      '¿Deshacer los cambios guardados de Menú? Volverá la versión publicada. Esto no se podrá revertir.',
    );
    expect(es.askUndoNew('Menú')).toBe(
      '¿Deshacer el documento nuevo Menú? Se borrará. Esto no se podrá revertir.',
    );
    expect(es.askUndoDeleted('Menú')).toBe(
      '¿Deshacer el borrado de Menú? Volverá la versión publicada.',
    );
    expect(es.askUndoAll(1)).toBe(
      '¿Deshacer los cambios guardados de 1 documento? Volverá su versión publicada. Esto no se podrá revertir.',
    );
    expect(es.askUndoAll(12345)).toBe(
      '¿Deshacer los cambios guardados de 12.345 documentos? Volverán sus versiones publicadas. Esto no se podrá revertir.',
    );
    expect(es.undoUnsavedLostOne).toBe(
      'Sus cambios sin guardar también se perderán.',
    );
    expect(es.undoUnsavedLostMany).toBe(
      'Sus cambios sin guardar también se perderán.',
    );
    expect(es.undoneLine).toBe('Cambios guardados deshechos.');
  });

  it('has the texts of the refused undos, exactly', () => {
    expect(es.undoNotDone).toBe('No se deshizo nada. Inténtalo de nuevo.');
    expect(es.undoUnconfirmed).toBe(
      'No pudimos confirmar si se deshizo. Revisa la lista.',
    );
    expect(es.undoStale).toBe(
      'La lista no estaba al día. Revísala e inténtalo de nuevo.',
    );
    expect(es.undoDuringPublish).toBe(
      'Hay una publicación en curso. Inténtalo cuando termine.',
    );
    expect(es.undoUnreadable('Menu')).toBe(
      'Menu no se puede deshacer por separado. Usa «Deshacer todo».',
    );
    expect(es.referencedByUndo('authors/ana', ['blog/a', 'blog/b'])).toBe(
      'authors/ana se usa en blog/a, blog/b. Quita esas referencias y vuelve a deshacer.',
    );
    expect(es.referencedByDeletedUndo('blog/a', 'authors/ana')).toBe(
      'blog/a usa authors/ana, que se borró. Deshaz primero ese borrado.',
    );
  });

  it('formats the sync time with its own tag', () => {
    expect(es.synced('2026-12-06T22:05:09Z', 'UTC')).toBe(
      'Sincronizado: 22:05:09',
    );
    expect(es.synced('not a date')).toBe('Sincronizado: not a date');
    expect(es.syncedMinutes('2026-12-06T22:05:09Z', 'UTC')).toBe(
      'Sincronizado: 22:05',
    );
    expect(es.buildsOff).toBe('Compilaciones desactivadas');
  });

  it('has the wrong-address text with a link, and without one, exactly', () => {
    expect(es.notCmsOrigin('http://cms.localhost:4400/')).toBe(
      'Abre el editor en http://cms.localhost:4400/. La vista previa y el guardado no funcionan en esta dirección.',
    );
    expect(es.notCmsOriginNoLink).toBe(
      'La vista previa y el guardado no funcionan en esta dirección.',
    );
  });

  it('puts a name passed in after a fixed noun and a colon', () => {
    expect(es.contentLoadFailed('post')).toBe(
      'No se pudieron cargar los documentos de la colección: post.',
    );
    expect(es.addBlock('hero')).toBe('Añadir bloque: hero');
    expect(es.addListItem('Características')).toBe('Añadir a Características');
    expect(es.addTitledItem('característica')).toBe('Añadir característica');
    expect(es.blockType('hero')).toBe('Bloque: hero');
  });

  it('joins the documents that refer to another one', () => {
    expect(es.referencedBySave('blog/a', ['blog/b', 'blog/c'])).toBe(
      'blog/a se usa en blog/b, blog/c. Quita esas referencias y vuelve a guardar.',
    );
  });

  it('has the texts of a field that shows only at another screen size', () => {
    expect(es.hiddenWord).toBe('oculto');
    expect(es.notAtThisSize).toBe('No se ve en este tamaño de pantalla.');
    expect(es.tryAnotherSize).toBe('Ver en otro tamaño');
    expect(es.seeAtSize('Móvil')).toBe('Ver en móvil');
  });

  it('has the texts of the preview toolbar', () => {
    expect(es.previewWidth).toBe('Ancho');
    expect(es.previewWidthDesktop).toBe('Escritorio (1024 px)');
    expect(es.previewWidthTablet).toBe('Tableta (768 px)');
    expect(es.previewWidthMobile).toBe('Móvil (390 px)');
    expect(es.previewFit).toBe('Ajustar');
    expect(es.previewFitHint).toBe(
      'Reduce la página para que quepa en el panel. Desactivado, se muestra a su tamaño real y se desplaza hacia los lados.',
    );
  });

  it('names the language select and the switch, with what its states mean', () => {
    expect(es.languageLabel).toBe('Idioma');
    expect(es.showOnSite).toBe('Mostrar en el sitio');
    expect(es.showPageOnSite).toBe('Mostrar esta página en el sitio');
    expect(es.shownOnSite(true)).toBe(
      'Los visitantes la verán cuando publiques.',
    );
    expect(es.shownOnSite(false)).toBe(
      'Los visitantes lo verán cuando publiques.',
    );
    expect(es.hiddenOnSite(true)).toBe(
      'Los visitantes no la verán cuando publiques.',
    );
    expect(es.hiddenOnSite(false)).toBe(
      'Los visitantes no lo verán cuando publiques.',
    );
    expect(es.alwaysShown).toBe('El sitio siempre muestra esta página.');
    expect(es.seeItsPage).toBe('Ver su página');
  });

  it('has the texts of the status bar disclosures, the panel toggle, the search box and the version', () => {
    expect(es.reportDisclosureLabel).toBe('Ayuda e informe de un problema');
    expect(es.hidePanel).toBe('Ocultar panel');
    expect(es.showPanel).toBe('Mostrar panel');
    expect(es.panelSeparator).toBe('Cambiar el ancho del panel');
    expect(es.contentSearchPlaceholder).toBe('Buscar páginas e items');
    expect(es.productVersion('0.1.0')).toBe('AnangkeCMS 0.1.0');
    expect([es.darkMode, es.lightMode]).toEqual(['Modo oscuro', 'Modo claro']);
  });
});

describe('es: form polish', () => {
  it('has the legend of the required star and the placeholder of an empty select, exactly', () => {
    expect(es.requiredLegend).toBe('* Obligatorio');
    expect(es.chooseOption).toBe('Elige una opción');
  });
});

describe('the in-use text of a delete', () => {
  it('names the document, says it is in use, and to save once its references are removed', () => {
    expect(es.deleteInUse('Una entrada')).toBe(
      'Una entrada está en uso. Antes de borrar, quita su referencia de aquí y guarda:',
    );
  });
});

describe('the line of the places that are not listed', () => {
  it('counts the places after the shown ones, in Spanish', () => {
    expect(es.placesMore(90)).toBe('y 90 más');
  });
});

describe('the line where an added item would go', () => {
  it.each([
    [en, 0, 'New: A'],
    [en, 1, 'New: A, 1 field to fill in'],
    [en, 4, 'New: A, 4 fields to fill in'],
    [es, 0, 'Nuevo: A'],
    [es, 1, 'Nuevo: A, falta 1 campo'],
    [es, 4, 'Nuevo: A, faltan 4 campos'],
  ])('counts the fields', (strings, count, words) => {
    expect(strings.newLine('A', count)).toBe(words);
  });

  it('has the chip in its tag', () => {
    expect([en.newTag('x'), es.newTag('x')]).toStrictEqual([
      'New · x',
      'Nuevo · x',
    ]);
  });
});
