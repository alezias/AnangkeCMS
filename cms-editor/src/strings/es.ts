// The Spanish texts of the editor, a chunk of its own that locales.ts loads when Spanish is chosen. Every key of `Strings`
// is here; the type refuses a gap. Data only: numbers, plurals and times go through format.ts and Intl with this file's own
// tag. A name passed in (a collection, a document, a type) follows a fixed noun and a colon, so no word has to agree with it.
import { minuteOf, numberOf, timeOf } from './format.ts';
import type { Strings } from './strings.ts';

const LOCALE = 'es';

export const es: Strings = {
  previewTitle: 'Vista previa del sitio',
  documentsHeading: 'Documentos de esta página',
  noDocuments: 'Esta página no lee ningún documento.',
  metadataGroup: (count) => `En la información de la página: ${count}`,
  thisPage: 'Esta página',
  sharedGroup: (count) => `Compartido en todo el sitio: ${count}`,
  sharedAlsoUsed: 'También se usan en otras páginas.',
  collectionLine: (collection, count) => `${collection} (${count})`,
  openCollection: (collection) => `Abrir ${collection} en Todo el contenido`,
  placeNames: {
    header: 'encabezado',
    nav: 'navegación',
    main: 'contenido',
    aside: 'lateral',
    footer: 'pie',
  },
  unsavedGroup: (count) => `Cambios sin guardar (${numberOf(count, LOCALE)})`,
  savedGroup: (count) => `Guardados, sin publicar (${numberOf(count, LOCALE)})`,
  noUnsaved: 'No hay cambios sin guardar',
  nothingToPublish: 'No hay nada por publicar',
  lookingForSaved: 'Buscando cambios guardados…',
  savedNotRead: 'No se pudieron leer los cambios guardados.',
  overwrittenLine:
    'También cambió en otra parte. Al publicar, tu versión reemplazará ese cambio.',
  restoringUnsaved: 'Recuperando tus cambios sin guardar…',
  unsavedNotRestored: 'No se pudieron recuperar tus cambios sin guardar.',
  discardAll: 'Descartar todo',
  discardNamed: (name) => `Descartar: ${name}`,
  askDiscardOne: (name) =>
    `¿Descartar los cambios sin guardar de ${name}? Esto no se podrá deshacer.`,
  askDiscardAll: (count) =>
    `¿Descartar los cambios sin guardar de ${numberOf(count, LOCALE)} ${new Intl.PluralRules(LOCALE).select(count) === 'one' ? 'documento' : 'documentos'}? Esto no se podrá deshacer.`,
  undoNamed: (name) => `Deshacer: ${name}`,
  undoAll: 'Deshacer todo',
  askUndoChanged: (name) =>
    `¿Deshacer los cambios guardados de ${name}? Volverá la versión publicada. Esto no se podrá revertir.`,
  askUndoNew: (name) =>
    `¿Deshacer el documento nuevo ${name}? Se borrará. Esto no se podrá revertir.`,
  askUndoDeleted: (name) =>
    `¿Deshacer el borrado de ${name}? Volverá la versión publicada.`,
  askUndoAll: (count) =>
    new Intl.PluralRules(LOCALE).select(count) === 'one'
      ? `¿Deshacer los cambios guardados de ${numberOf(count, LOCALE)} documento? Volverá su versión publicada. Esto no se podrá revertir.`
      : `¿Deshacer los cambios guardados de ${numberOf(count, LOCALE)} documentos? Volverán sus versiones publicadas. Esto no se podrá revertir.`,
  undoUnsavedLostOne: 'Sus cambios sin guardar también se perderán.',
  undoUnsavedLostMany: 'Sus cambios sin guardar también se perderán.',
  undoneLine: 'Cambios guardados deshechos.',
  publishWithCount: (count) => `Publicar (${numberOf(count, LOCALE)})`,
  sharedChip: 'También se usa en otras páginas',
  contentHeading: 'Todo el contenido',
  tabsLabel: 'Documentos',
  backToList: (tab) => `Volver a ${tab}`,
  contentSearchLabel: 'Buscar contenido',
  contentLoading: 'Cargando…',
  contentSearching: 'Buscando en las colecciones…',
  contentEmpty: 'Todavía no hay documentos en esta colección.',
  contentSchemaFailed: 'No se pudieron cargar las colecciones de este sitio.',
  contentLoadFailed: (collection) =>
    `No se pudieron cargar los documentos de la colección: ${collection}.`,
  contentMatches: (count) => {
    const one = new Intl.PluralRules(LOCALE).select(count) === 'one';
    return one
      ? `${numberOf(count, LOCALE)} documento coincide.`
      : `${numberOf(count, LOCALE)} documentos coinciden.`;
  },
  contentNoMatches: (query) => `Ningún documento coincide con «${query}».`,
  newDocument: 'Nuevo documento',
  newDocumentCollection: 'Colección',
  newDocumentTitle: 'Título',
  newDocumentId: (id) => `Id: ${id}`,
  newDocumentNoId:
    'El título necesita al menos una letra o un dígito para formar un id.',
  newDocumentFixed: (collections) =>
    `No se ofrecen, porque sus documentos son un conjunto fijo: ${collections}.`,
  createDocument: 'Crear',
  newPage: 'Nueva página',
  duplicatePage: (name) => `Duplicar ${name}`,
  copyOf: (name) => `Copia de ${name}`,
  newPageKind: 'Tipo de página',
  newPageAddress: (address) => `Dirección: ${address}`,
  changeAddress: 'Cambiar',
  newPageMenuHint: 'Para ponerla en un menú, añade allí un enlace.',
  newPageFillIn: (fields) => `Para ver esta página, completa: ${fields}`,
  newPageAfterPublish: 'Verás esta página aquí después de publicarla.',
  deleteDocument: (name) => `Borrar “${name}”`,
  confirmDelete: (name) => `¿Borrar ${name}? Su archivo se quitará del sitio.`,
  confirmDeleteNew: (name) => `¿Borrar ${name}?`,
  confirmDeleteAction: 'Sí, borrar',
  deleteInUse: (name) =>
    `${name} está en uso. Antes de borrar, quita su referencia de aquí y guarda:`,
  placesMore: (count) => `y ${count} más`,
  badgeError: 'Error',
  badgeReadOnly: 'Solo lectura',
  badgeHidden: 'Oculto',
  hiddenPageTag: 'Página oculta',
  badgeBuildTime: 'Al compilar',
  breadcrumbLabel: 'Ruta de navegación',
  breadcrumbPage: 'Página',
  byPageTab: 'Por página',
  breadcrumbItem: (position) => `Elemento ${position}`,
  breadcrumbEmptyName: '(nombre vacío)',
  breadcrumbMore: 'Mostrar los pasos intermedios',
  homeName: 'Inicio',
  savePublishLabel: 'Guardar y publicar',
  save: 'Guardar',
  saveWithCount: (count) => `Guardar (${numberOf(count, LOCALE)})`,
  changedMark: 'cambios sin guardar',
  undoThisChange: 'Deshacer este cambio',
  undoListChanges: 'Deshacer todos los cambios de esta lista',
  redo: 'Rehacer',
  undoChangeIn: (label) => `Deshacer el cambio en ${label}`,
  changeUndone: 'Cambio deshecho.',
  discardChanges: 'Descartar cambios',
  discardedLine: 'Cambios descartados.',
  undoDiscard: 'Deshacer',
  undoing: 'Deshaciendo…',
  publish: 'Publicar',
  saving: 'Guardando',
  saved: 'Guardado',
  publishing: 'Publicando',
  published: 'Publicado',
  savingLine: 'Guardando…',
  saveWaitsForPreview: 'Se guardará cuando la vista previa esté lista.',
  savedLine: 'Guardado.',
  savedUpdatingLine: 'Guardado. La vista previa se está actualizando.',
  publishingLine: 'Publicando. Puede tardar unos minutos…',
  publishedAt: (iso) => `Publicado a las ${minuteOf(iso, LOCALE)}.`,
  waitingForPreview: 'Esperando a que la vista previa termine de actualizarse…',
  publishNeedsRestore: 'Espera mientras se restauran tus cambios sin guardar.',
  publishRetryDrafts: (button) =>
    `Para continuar, pulsa "${button}", más arriba.`,
  publishNeedsConflicts: 'Resuelve los cambios en conflicto para publicar.',
  publishNeedsSave: 'Guarda tus cambios para publicarlos.',
  keepMine: 'Conservar los míos',
  discardMine: 'Descartar los míos',
  useTheirs: 'Usar los otros',
  otherVersion: (value) => `Otra versión: ${value}`,
  emptyValue: 'vacío',
  changeStates: {
    created: 'Creado',
    modified: 'Modificado',
    deleted: 'Borrado',
  },
  draftsNotKept:
    'Los cambios sin guardar no se están conservando en este navegador.',
  missingDrafts: 'Cambios sin guardar de documentos que ya no existen',
  copyDraft: 'Copiar como JSON',
  discardDraft: 'Descartar',
  retryDrafts: 'Volver a cargar los cambios sin guardar',
  frameWaiting:
    'La vista previa se abrirá cuando el nodo de vista previa esté listo.',
  nodeStopped: 'El nodo de vista previa está detenido.',
  nodeStarting: 'El nodo de vista previa se está iniciando.',
  nodeRestarting: 'El nodo de vista previa se está reiniciando.',
  openingSite: 'Abriendo tu sitio…',
  slowStart: 'Está tardando más de lo normal…',
  firstBuildStart:
    'Preparando tu sitio por primera vez. Puede tardar unos minutos.',
  nodeFailed: (line) => `El nodo de vista previa falló: ${line}`,
  previewUnanswered:
    'La vista previa no respondió. Es probable que este navegador bloquee la cookie de la vista previa: usa un navegador basado en Chromium (Chrome, Edge, Brave). Si ya usas uno, pulsa Recargar vista previa.',
  previewNotAnswering:
    'La vista previa no responde. Prueba con Recargar vista previa.',
  reloadPreview: 'Recargar vista previa',
  previewClicks: 'Clics en la página',
  previewEdit: 'Editar',
  previewBrowse: 'Navegar',
  previewWidth: 'Ancho',
  previewWidthDesktop: 'Escritorio (1024 px)',
  previewWidthTablet: 'Tableta (768 px)',
  previewWidthMobile: 'Móvil (390 px)',
  previewFit: 'Ajustar',
  previewFitHint:
    'Reduce la página para que quepa en el panel. Desactivado, se muestra a su tamaño real y se desplaza hacia los lados.',
  notCmsOrigin: (link) =>
    `Abre el editor en ${link}. La vista previa y el guardado no funcionan en esta dirección.`,
  notCmsOriginNoLink:
    'La vista previa y el guardado no funcionan en esta dirección.',
  previewOutdated:
    'La vista previa está desactualizada. Tus cambios no se verán aquí hasta que se actualice.',
  previewMismatch:
    'El CMS se actualizó. Recarga esta página en el navegador; tus cambios sin guardar se conservarán.',
  imagePlaceholder: 'falta una imagen, se muestra un marcador',
  markdownPlugins:
    'Markdown mostrado sin los plugins ni el resaltado del sitio',
  renderFailed: (path, text) => `No se pudo renderizar ${path}: ${text}`,
  renderTimeout:
    'El renderizado tardó demasiado y se detuvo. Recarga la vista previa para intentarlo de nuevo.',
  renderWorkerFailed: (line) => `El código del sitio no se cargó: ${line}`,
  pageNotRendered:
    'Esta página no funciona. Revisa tu último cambio o avisa a quien desarrolla el sitio.',
  renderWarning: (path) => `${path} no funciona. Corrígela antes de publicar.`,
  requestFailed: 'No se pudo conectar con el servidor.',
  requestAnswerFailed: (text) => `El servidor respondió con un error: ${text}`,
  internalError:
    'Algo falló en el servidor. Inténtalo de nuevo. Si se repite, avisa a quien administra el sitio.',
  publicImageMissingWarning:
    'Una imagen que usa este documento no está en la carpeta pública',
  warningFallback: (code) => `Aviso: ${code}`,
  mediaCollisionIssue: 'Ya hay otra imagen con este nombre. Elige otra imagen.',
  stagedImageMissingIssue: 'La imagen subida ya no está. Vuelve a subirla.',
  saveRenderRefused:
    'la vista previa no puede renderizar esta página con tus cambios; no se puede guardar hasta que se renderice',
  saveRequiredEmpty:
    'hay un campo obligatorio vacío; complétalo antes de guardar',
  saveRequiredUnchecked:
    'no se pudieron comprobar los campos obligatorios; vuelve a intentar guardar',
  deleteChanged: 'No se borró: cambió en otra parte.',
  saveChangedAgain: 'Volvió a cambiar. Pulsa Guardar.',
  joinedElsewhere: 'Se unieron los cambios hechos en otra parte.',
  conflictFields: (name) => `En «${name}» también cambió en otra parte:`,
  fixedDocumentNote:
    'Este documento forma parte del conjunto fijo del sitio: se puede editar, no borrar.',
  saveFixedCollection: (key) =>
    `«${key}» está en una colección con un conjunto fijo de documentos, así que no se puede crear, borrar ni mover, y su tipo no puede cambiar.`,
  documentExists: (key) => `«${key}» ya existe. Elige otro título.`,
  documentDeleted: (key) => `Se borró ${key}.`,
  referencedByDeveloper: (document, referrers) =>
    `${document} se usa en ${referrers.join(', ')}. Alguien del equipo de desarrollo tiene que cambiarlos primero.`,
  referencedBySave: (document, referrers) =>
    `${document} se usa en ${referrers.join(', ')}. Quita esas referencias y vuelve a guardar.`,
  referencedByPublish: (document, referrers) =>
    `${document} se usa en ${referrers.join(', ')}. Quita esas referencias y vuelve a publicar.`,
  referencedByDelete: (document, referrers) =>
    `${document} se usa en ${referrers.join(', ')}. Quita esas referencias y vuelve a borrar.`,
  saveNetworkFailed:
    'No se pudo conectar con el servidor. Recarga antes de volver a guardar.',
  saveShapeFailed:
    'No se entendió la respuesta del servidor. Recarga antes de volver a guardar.',
  saveHttpFailed: (status, text) => `No se guardó (${status}): ${text}`,
  saveInvalid: 'No se guardó: hay un campo no válido.',
  saveFailed: 'No se pudo guardar y no se conservó nada. Inténtalo de nuevo.',
  saveCommitted:
    'Se guardó, pero no se pudieron leer las nuevas revisiones. Recarga antes de volver a guardar.',
  saveNotDone: 'No se guardó. Inténtalo de nuevo.',
  saveNoBundle: 'El sitio todavía no está compilado, así que no se guardó.',
  saveDuringPublish:
    'Hay una publicación en curso. Vuelve a guardar cuando termine.',
  undoNotDone: 'No se deshizo nada. Inténtalo de nuevo.',
  undoUnconfirmed: 'No pudimos confirmar si se deshizo. Revisa la lista.',
  undoStale: 'La lista no estaba al día. Revísala e inténtalo de nuevo.',
  undoDuringPublish: 'Hay una publicación en curso. Inténtalo cuando termine.',
  undoUnreadable: (name) =>
    `${name} no se puede deshacer por separado. Usa «Deshacer todo».`,
  referencedByUndo: (document, referrers) =>
    `${document} se usa en ${referrers.join(', ')}. Quita esas referencias y vuelve a deshacer.`,
  referencedByDeletedUndo: (post, author) =>
    `${post} usa ${author}, que se borró. Deshaz primero ese borrado.`,
  publishNetworkFailed:
    'No se pudo conectar con el servidor. Recarga antes de volver a publicar.',
  publishShapeFailed:
    'No se entendió la respuesta del servidor. Recarga antes de volver a publicar.',
  publishHttpFailed: (status, text) => `No se publicó (${status}): ${text}`,
  publishNothing: 'No hay nada que publicar.',
  publishDone: (commit) => `Publicado: ${commit}.`,
  publishOverwrote: (key, commit) =>
    `Tu versión de ${key} reemplazó un cambio hecho en otra parte (${commit}).`,
  publishRenamed: (key, from, to) =>
    `${key} se renombró de ${from} a ${to}. Revísalo antes de volver a publicar: se enviaría un duplicado por el cambio de nombre.`,
  publishBuildCheckSkipped:
    'El sitio tiene un error, y tus cambios podrían no verse hasta que se corrija. Avisa a quien desarrolla el sitio.',
  publishInvalid: 'No se publicó: hay un documento no válido.',
  publishBuildFailed: 'No se publicó. El sitio dice:',
  publishCheckNewOrDeleted: 'No se publicó. Revisa primero lo nuevo o borrado:',
  publishMoreNames: (count) => `y ${count} más`,
  publishSiteSays: (error) => `El sitio dice: ${error}`,
  publishPushFailed:
    'No se publicó: los cambios no llegaron al repositorio. Inténtalo de nuevo. Si se repite, avisa al desarrollador del sitio.',
  publishPushRejected:
    'No se publicó: el sitio está cambiando en el repositorio. Inténtalo de nuevo en un momento.',
  publishSyncFailed:
    'No se publicó: no se pudieron unir los cambios guardados con la última versión del sitio. Inténtalo de nuevo. Si se repite, avisa al desarrollador del sitio.',
  publishFailedUnexpectedly:
    'La publicación falló por un error inesperado. Inténtalo de nuevo.',
  publishBusy:
    'El repositorio está ocupado, así que no se publicó nada. Inténtalo de nuevo.',
  publishPreviewUpdating:
    'La vista previa todavía se está actualizando, así que no se publicó nada. Inténtalo de nuevo cuando termine.',
  publishUpstreamChanged:
    'El código del sitio cambió mientras se publicaba, así que no se publicó nada. Tus cambios guardados se conservan. Inténtalo de nuevo.',
  publishInProgress:
    'Hay otra publicación en curso, así que no se publicó nada. Inténtalo de nuevo cuando termine.',
  publishRemoteMoved:
    'El remoto cambió mientras se publicaba, así que no se publicó nada. Tus cambios guardados se conservan. Vuelve a publicar.',
  publishNoBundle:
    'El sitio todavía no está compilado, así que no se publicó nada.',
  buildStates: {
    building: 'Compilando el sitio',
  },
  buildFailed: (line) => `Falló la compilación: ${line}`,
  synced: (iso, timeZone) => `Sincronizado: ${timeOf(iso, LOCALE, timeZone)}`,
  syncedMinutes: (iso, timeZone) =>
    `Sincronizado: ${minuteOf(iso, LOCALE, timeZone)}`,
  buildsOff: 'Compilaciones desactivadas',
  neverSynced: 'Todavía sin sincronizar',
  syncFailed: (line) => `Falló la sincronización: ${line}`,
  noPageShowsThis: 'No se encontró una página que muestre esto',
  documentFailed: (text) => `No se pudo abrir el documento: ${text}`,
  draftChanged: 'Este documento cambió desde que empezaste a editarlo.',
  editedInAnotherTab: 'Este documento se está editando en otra pestaña.',
  readOnlyCollection:
    'Esta colección es de solo lectura: sus documentos se muestran, pero no se pueden cambiar aquí.',
  readOnlyFormat:
    'El editor no escribe este formato de archivo, así que el documento no se puede cambiar aquí.',
  appliesAfterRebuild:
    'Se ve en la vista previa después de una actualización que empieza al guardar.',
  appliesAfterRebuildSome:
    'Los cambios en algunos campos de este documento se ven en la vista previa después de una actualización que empieza al guardar.',
  bodyPreviewAfterSave: 'El cuerpo se previsualiza después de guardar.',
  addBodyText: 'Añadir texto al cuerpo',
  bodyNotShown: 'Esta página no muestra este texto',
  showInPreview: 'Mostrar en la vista previa',
  seeItsPage: 'Ver su página',
  notShownOnPage: 'No se muestra en esta página',
  usedInMetadata: 'En la información de la página, no visible',
  goToPage: 'Ir a esta página',
  hiddenOnPage: 'oculto en esta página',
  notFoundOnPage: 'no se encontró en esta página',
  hiddenWord: 'oculto',
  notAtThisSize: 'No se ve en este tamaño de pantalla.',
  tryAnotherSize: 'Ver en otro tamaño',
  seeAtSize: (size) => `Ver en ${size.toLowerCase()}`,
  showMore: 'Ver más',
  showLess: 'Ver menos',
  alsoLabel: 'También:',
  addressName: 'Dirección',
  nothingToEdit: 'No editable',
  calculatedBySite: 'No se edita aquí: el sitio lo pone solo.',
  pageNotSearched: 'No se encontró. Búscalo en la lista.',
  severalDocuments: 'Esto está en varios documentos. Elige uno en la lista.',
  fieldPathLabel: (labels) => labels.join(' › '),
  valueMismatch:
    'Este valor no se ajusta al campo que describe su esquema, así que se edita como JSON.',
  requiredField: 'Este campo es obligatorio.',
  requiredLegend: '* Obligatorio',
  invalidJson: (text) => `JSON no válido: ${text}`,
  otherFields: 'Otros campos',
  bodyLabel: 'Contenido',
  editContent: 'Editar su contenido',
  changesEverywhere: 'Cambiará en todas partes donde aparece.',
  changeWhichShown: 'Cambiar cuál se muestra',
  changesHereOnly: 'Solo cambiará este lugar.',
  changeThisList: 'Cambiar esta lista',
  listActions: 'Reemplaza, agrega, quita o reordena.',
  fixedListActions: 'Reemplaza o reordena.',
  fixedOrder: 'Orden fijo',
  fixedOrderHint:
    'El sitio decide cuáles aparecen aquí y en qué orden. Para cambiarlo, avisa a quien desarrolla el sitio.',
  clearChoice: 'Ninguno',
  chooseOption: 'Elige una opción',
  addListItem: (label) => `Añadir a ${label}`,
  addTitledItem: (title) => `Añadir ${title}`,
  removeItem: 'Quitar',
  moveUp: 'Subir',
  moveDown: 'Bajar',
  moveUpItem: (position) => `Subir el elemento ${position}`,
  moveDownItem: (position) => `Bajar el elemento ${position}`,
  removeItemAt: (position) => `Quitar el elemento ${position}`,
  addBlock: (type) => `Añadir bloque: ${type}`,
  blockType: (type) => `Bloque: ${type}`,
  itemTitle: (position) => `Elemento ${position}`,
  toFillIn: (count) => (count === 1 ? 'Falta 1' : `Faltan ${count}`),
  saveToKeep: 'Falta guardar',
  newTag: (label) => `Nuevo · ${label}`,
  newLine: (name, count) =>
    count === 0
      ? `Nuevo: ${name}`
      : `Nuevo: ${name}, ${count === 1 ? 'falta 1 campo' : `faltan ${count} campos`}`,
  listRange: (min, max) => `de ${min} a ${max}`,
  exactly: (count) => `exactamente ${count}`,
  atLeast: (count) => `mínimo ${count}`,
  atMost: (count) => `máximo ${count}`,
  characters: (limit) => `${limit} caracteres`,
  moreThan: (count) => `más de ${count}`,
  lessThan: (count) => `menos de ${count}`,
  wrongAddress: 'una dirección web completa, como https://example.com',
  wrongEmail: 'un correo completo, como nombre@example.com',
  wrongFormat: 'no tiene el formato que pide el sitio',
  notANumber: 'no es un número',
  whichNumber: '¿Cuál es?',
  decimalSign: ',',
  notAccepted: 'el sitio no acepta este valor',
  listFull: (max) => `Máximo ${max}. Quita uno para añadir otro.`,
  savedToo: (names) => `Guardado: ${names.join(', ')}.`,
  notSavedCheck: 'No se guardó. Revisa:',
  refusedKey:
    'El editor no puede escribir esta clave, así que este campo es de solo lectura.',
  yes: 'Sí',
  no: 'No',
  documentUnreadable: (text) => `No se pudo leer este archivo: ${text}`,
  rootFallbackNote: (discriminator) =>
    `Falta ${discriminator} o no nombra ningún tipo de documento, así que el documento se edita como JSON.`,
  documentType: 'Tipo',
  lastValidVersion:
    'Se muestra la última versión válida: tus cambios no se ajustan al esquema. Los campos que no se ajustan están marcados.',
  thumbnailOf: (path) => `Miniatura de ${path}`,
  uploadImage: 'Subir imagen',
  clearImage: 'Quitar',
  uploadingImage: 'Subiendo la imagen…',
  newImageNotSaved: 'Imagen nueva, aún sin guardar',
  chooseImage: 'Elegir imagen',
  copyPath: 'Copiar ruta',
  pathCopied: 'Ruta copiada',
  pathCopyFailed: 'No se pudo copiar la ruta. Selecciónala y cópiala tú.',
  externalImage: 'Imagen externa',
  openExternal: 'Abrir',
  openExternalNamed: (host) =>
    `Abrir la imagen de ${host} en una pestaña nueva`,
  webAddressLabel: 'Dirección web',
  useAddress: 'Usar esta dirección',
  useWebAddress: 'Usar una dirección web',
  cancel: 'Cancelar',
  webAddressRefused:
    'Escribe una dirección que empiece por https://. No se pueden usar direcciones que empiecen por http:, javascript: o data:.',
  pickerTitle: 'Elige una imagen',
  searchImages: 'Buscar imágenes',
  imagesLoading: 'Cargando imágenes…',
  imagesFailed: (text) => `No se pudieron cargar las imágenes: ${text}`,
  tryAgain: 'Reintentar',
  noPublicImages: 'No hay imágenes en la carpeta pública.',
  howToUploadImage: 'Para añadir una nueva, usa Subir imagen.',
  noSiteImages: 'No hay imágenes para elegir.',
  noMatchingImages: (query) => `Ninguna imagen coincide con «${query}».`,
  listTruncated: (count) =>
    `La lista se detiene en ${count} imágenes, así que algunas no se muestran.`,
  imageListLabel: 'Imágenes de la carpeta pública',
  siteImageListLabel: 'Imágenes del sitio',
  selectedImage: 'Seleccionada',
  showingRange: (from, to, total) => `Mostrando de ${from} a ${to} de ${total}`,
  previousPage: 'Página anterior',
  nextPage: 'Página siguiente',
  pageOfPages: (page, pages) => `Página ${page} de ${pages}`,
  useThisImage: 'Usar esta imagen',
  pendingImage: (name) => `Seleccionada: ${name}`,
  imageFileMissing: 'no se encontró el archivo',
  imageUploadFailed: (text) => `No se subió la imagen: ${text}`,
  imageTypeRefused: 'Usa una imagen PNG, JPEG, WebP, AVIF o GIF.',
  imageSizeRefused: 'La imagen pesa más de 10 MB. Usa una más ligera.',
  imageUnreadable: 'El archivo no es una imagen que se pueda leer.',
  choicesFailed: (text) => `No se pudieron cargar las opciones: ${text}`,
  reportProblem: 'Informar de un problema',
  reportDisclosureLabel: 'Ayuda e informe de un problema',
  hidePanel: 'Ocultar panel',
  showPanel: 'Mostrar panel',
  panelSeparator: 'Cambiar el ancho del panel',
  contentSearchPlaceholder: 'Buscar páginas e items',
  productVersion: (version) => `AnangkeCMS ${version}`,
  signedOut: 'Tu sesión terminó.',
  signedOutKept: 'Tus cambios siguen en este navegador.',
  signIn: 'Ingresar para guardar y publicar',
  signOut: 'Salir',
  darkMode: 'Modo oscuro',
  lightMode: 'Modo claro',
  reportProblemHint:
    'Descarga un archivo con la configuración de este CMS y sus últimos errores. Envíalo a quien desarrolla el sitio. Léelo antes de publicarlo en internet.',
  languageLabel: 'Idioma',
  languageLoadFailed: 'No se pudo cargar ese idioma.',
  showOnSite: 'Mostrar en el sitio',
  showPageOnSite: 'Mostrar esta página en el sitio',
  shownOnSite: (page) =>
    `Los visitantes ${page ? 'la' : 'lo'} verán cuando publiques.`,
  hiddenOnSite: (page) =>
    `Los visitantes no ${page ? 'la' : 'lo'} verán cuando publiques.`,
  alwaysShown: 'El sitio siempre muestra esta página.',
  pageHidden: 'Esta página ahora está oculta en el sitio.',
  showAgain: 'Volver a mostrarla',
  pageMissing: 'Esta página no existe con tus cambios.',
  pageMissingDiscard:
    'Descarta tus cambios para recuperar esta página. Si los guardas y publicas, esta página se borrará del sitio.',
  pageMissingUndo:
    'Para recuperar esta página, abre el documento que la borró y deshaz ese cambio.',
  pageMissingQuiet:
    'Esta página no está en la vista previa. Puede que se haya borrado, o que aparezca cuando el sitio termine de actualizarse.',
  goHomePage: 'Ir a la página de inicio',
  choosePage: 'Elegir una página',
  typeAddress: 'O escribe una dirección',
  addressLabel: 'Dirección',
  showAddress: 'Mostrar',
  otherSite: 'Escribe una dirección de este sitio.',
  noPageAt: 'No hay ninguna página en esta dirección.',
};
