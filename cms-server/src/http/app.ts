import { apiError } from 'cms-contract';
import { Hono } from 'hono';
import type { BundleStore } from '../bundle/store.ts';
import type { CmsConfig } from '../config/schema.ts';
import type { DiagnosticsInput } from '../diagnostics/report.ts';
import type { Repo } from '../git/ops.ts';
import { type Logger, logger } from '../log.ts';
import type { AddressBooks } from '../preview/address-book.ts';
import type { StatusSource } from '../preview/status.ts';
import { type FormValue, formValueIn } from '../references/public-form.ts';
import type { PollLoop } from '../sync/poll.ts';
import { type Actor, actorMiddleware } from './actor.ts';
import { registerBundleRoutes } from './bundle-routes.ts';
import { registerChangeRoutes, type SaveRouteDeps } from './changes-routes.ts';
import { registerDiagnosticsRoutes } from './diagnostics-routes.ts';
import {
  type DocumentPageRouteDeps,
  registerDocumentPageRoutes,
} from './document-page-routes.ts';
import { registerDocumentUsageRoutes } from './document-usage-routes.ts';
import { type EditorRouteDeps, editorRoutes } from './editor-routes.ts';
import { errorJson } from './errors.ts';
import { rejectForeignOrigin, rejectUnlessHostAllowed } from './guard.ts';
import { type HealthRouteDeps, registerHealthRoutes } from './health-routes.ts';
import { type MediaRouteDeps, mediaRoutes } from './media.ts';
import { registerMediaUsageRoutes } from './media-usage-routes.ts';
import {
  type OverlayRouteDeps,
  registerOverlayRoutes,
} from './overlay-routes.ts';
import {
  type PreviewUrlRouteDeps,
  registerPreviewUrlRoutes,
} from './preview-url-routes.ts';
import { baseOf, registerPublicFileRoutes } from './public-file-routes.ts';
import { registerPublicMediaRoutes } from './public-media-routes.ts';
import {
  type PublishRouteDeps,
  registerPublishRoutes,
} from './publish-routes.ts';
import { logRequests, type Requests, refuseWhileStopping } from './requests.ts';
import { requireRole } from './roles.ts';
import { requireSession } from './session.ts';
import {
  registerSignInRoutes,
  type SignInRouteDeps,
} from './sign-in-routes.ts';
import { registerSiteImageRoutes } from './site-image-routes.ts';
import { registerSiteRoutes, type SiteRouteDeps } from './site-routes.ts';
import { registerSourceMediaRoutes } from './source-media-routes.ts';
import {
  answerUnexpected,
  errorReporterOf,
  errorsOnly,
} from './unexpected-errors.ts';
import { registerUsersRoutes } from './users-routes.ts';

type PreviewNodeShownAt = NonNullable<
  DocumentPageRouteDeps['drafts']
>['shownAt'];

// What the routes need from the outside. Each route group adds its own field.
export interface AppDeps {
  readonly editor: EditorRouteDeps;
  readonly media: MediaRouteDeps;
  // `media.publicFolder` of the config: where an upload for a public image field goes by default.
  readonly publicFolder?: string | undefined;
  // The CMS's own origin (origins.cms). The Host check allows its host; run.ts sets it.
  readonly cmsOrigin: string;
  // The actor of a request that nobody is signed in for: save and publish take the commit author from it. run.ts sets it from git.author.
  readonly actor: Actor;
  // The server's requests in flight. Once they stop, every write is refused. run.ts sets it.
  readonly requests?: Requests | undefined;
  // Where each request's line goes. Without it no request is logged.
  readonly requestLog?: Logger | undefined;
  // The sign-in. With it every route needs a session, except the open ones of session.ts. Without it every route is open.
  readonly signIn?: SignInRouteDeps | undefined;
  // GET /healthz and GET /readyz. Registered whenever it is given.
  readonly health?: HealthRouteDeps | undefined;
  // GET /api/site. Registered whenever it is given.
  readonly site?: SiteRouteDeps | undefined;
  // GET /api/diagnostics. Registered whenever it is given.
  readonly diagnostics?: DiagnosticsInput | undefined;
  // Optional until: the bundle routes are registered only when this and `workingCopy` are given.
  readonly bundle?: BundleStore;
  // The site folder of the working copy: the files of the bundle's documents are read from it.
  readonly workingCopy?: string;
  // The repo's operations: GET /api/changes reads the changes from it. Registered with `bundle` and `workingCopy`.
  readonly repo?: Repo;
  // PUT /api/changes. Registered with `bundle`, `workingCopy` and `repo`.
  readonly save?: SaveRouteDeps | undefined;
  // The preview status that GET /api/status adds beside the bundle. Registered with `bundle` and `workingCopy`.
  readonly status?: StatusSource | undefined;
  // The address books of the preview node: GET /api/documents/page reads them. Registered with `bundle` and `workingCopy`.
  readonly addressBooks?: AddressBooks | undefined;
  // Where the preview node would show a draft: POST /api/documents/page-address asks it. Registered with `addressBooks` and
  // `overlay`.
  readonly shownAt?: PreviewNodeShownAt | undefined;
  // The site config's collections: GET /api/schema names the format a configured collection creates. Registered with `bundle`.
  readonly collections?: CmsConfig['collections'] | undefined;
  // GET /api/overlay. Registered with `bundle`, `workingCopy` and `repo`. `mediaFolder` is config.media.folder.
  readonly overlay?: Pick<OverlayRouteDeps, 'mediaFolder' | 'log'> | undefined;
  // GET /api/preview-url. Registered whenever it is given: the URL needs no bundle.
  readonly previewUrl?: PreviewUrlRouteDeps | undefined;
  // POST /api/publish. Registered whenever it is given.
  readonly publish?: PublishRouteDeps | undefined;
  // Each /api call is recorded here, so the poll loop syncs while a session is open. Without it the loop never starts.
  readonly activity?: Pick<PollLoop, 'touch'> | undefined;
}

// Hono only routes: the modules behind the routes don't import Hono.
export function createApp(deps: AppDeps): Hono {
  const app = new Hono();
  app.onError(
    answerUnexpected(
      errorReporterOf(deps.requestLog ?? logger, deps.diagnostics),
    ),
  );
  // Before the guards, so a refused request has a line too.
  if (deps.requestLog !== undefined) app.use('*', logRequests(deps.requestLog));
  app.use('*', errorsOnly);
  // Before any route, so every route refuses a Host that is not this CMS's.
  app.use('*', async (c, next) => {
    const refused = rejectUnlessHostAllowed(c.req.raw, deps.cmsOrigin);
    if (refused !== null) return refused;
    await next();
  });
  // After the Host check, before any route: a write from another origin is refused on every route.
  app.use('*', async (c, next) => {
    const refused = rejectForeignOrigin(c.req.raw, deps.cmsOrigin);
    if (refused !== null) return refused;
    await next();
  });
  // Before the sign-in, so a write that comes during a stop reads and changes nothing.
  if (deps.requests !== undefined)
    app.use('*', refuseWhileStopping(deps.requests));
  // After the two guards and before any route, so every route is closed unless it is listed as open.
  if (deps.signIn !== undefined)
    app.use('*', requireSession(deps.signIn), requireRole);
  // After the guards, so a refused request gets no actor. Save and publish read it.
  app.use('*', actorMiddleware(deps.actor, deps.cmsOrigin));
  // After the guards, so a refused request is not activity. Every /api call counts.
  app.use('/api/*', async (_c, next) => {
    deps.activity?.touch();
    await next();
  });
  if (deps.health !== undefined) registerHealthRoutes(app, deps.health);
  if (deps.signIn !== undefined) {
    registerSignInRoutes(app, deps.signIn);
    registerUsersRoutes(app, { ...deps.signIn, cmsOrigin: deps.cmsOrigin });
  }
  app.route('/', editorRoutes(deps.editor));
  const base = baseOf(deps.bundle);
  const formValue: FormValue | undefined =
    deps.bundle !== undefined && deps.workingCopy !== undefined
      ? formValueIn(deps.bundle, deps.workingCopy)
      : undefined;
  app.route(
    '/',
    mediaRoutes({
      ...deps.media,
      publicUploads:
        deps.workingCopy === undefined
          ? undefined
          : {
              siteFolder: deps.workingCopy,
              publicFolder: deps.publicFolder ?? 'images',
              base,
              formValue,
            },
    }),
  );
  // GET /api/media/public (the images of the site's public folder), GET /media/public/* (one of them by its path, also
  // before it is saved) and GET /api/media/file (the picture an image() field names).
  if (deps.workingCopy !== undefined) {
    registerPublicMediaRoutes(app, deps.workingCopy, base, formValue);
    registerPublicFileRoutes(app, {
      siteFolder: deps.workingCopy,
      stagingDir: deps.media.stagingDir,
      base,
      previewOrigin: deps.editor.previewOrigin,
    });
    registerSiteImageRoutes(app, deps.workingCopy);
  }
  if (deps.bundle !== undefined && deps.workingCopy !== undefined)
    registerBundleRoutes(
      app,
      deps.bundle,
      deps.workingCopy,
      deps.repo,
      deps.status,
      deps.collections,
    );
  // GET /api/media/source: the images under src/ for an image() field, and GET /media/source/<hash> for the preview.
  if (deps.bundle !== undefined && deps.workingCopy !== undefined)
    registerSourceMediaRoutes(app, {
      bundles: deps.bundle,
      siteFolder: deps.workingCopy,
      cmsOrigin: deps.media.cmsOrigin,
      repo: deps.repo,
      collections: deps.collections,
    });
  // GET /api/media/usage: which documents name each image. Without a repo it reads the bundle's documents alone.
  if (deps.bundle !== undefined && deps.workingCopy !== undefined)
    registerMediaUsageRoutes(app, deps.bundle, deps.workingCopy, deps.repo);
  // GET /api/documents/usage: the fields that name one document, which the editor shows before it offers a delete.
  if (deps.bundle !== undefined && deps.workingCopy !== undefined)
    registerDocumentUsageRoutes(
      app,
      deps.bundle,
      deps.workingCopy,
      deps.collections,
      deps.repo,
    );
  // GET /api/documents/page: the page that shows one document.
  if (
    deps.bundle !== undefined &&
    deps.workingCopy !== undefined &&
    deps.addressBooks !== undefined
  )
    registerDocumentPageRoutes(app, {
      store: deps.bundle,
      books: deps.addressBooks,
      siteFolder: deps.workingCopy,
      collections: deps.collections,
      repo: deps.repo,
      drafts:
        deps.shownAt === undefined || deps.overlay === undefined
          ? undefined
          : {
              shownAt: deps.shownAt,
              media: deps.media,
              mediaFolder: deps.overlay.mediaFolder,
              log: deps.overlay.log ?? logger,
            },
    });
  if (
    deps.bundle !== undefined &&
    deps.workingCopy !== undefined &&
    deps.repo !== undefined
  )
    registerChangeRoutes(app, {
      bundles: deps.bundle,
      repo: deps.repo,
      siteFolder: deps.workingCopy,
      media: deps.media,
      save: deps.save,
    });
  if (
    deps.bundle !== undefined &&
    deps.workingCopy !== undefined &&
    deps.repo !== undefined &&
    deps.overlay !== undefined
  )
    registerOverlayRoutes(app, {
      bundles: deps.bundle,
      repo: deps.repo,
      siteFolder: deps.workingCopy,
      media: deps.media,
      mediaFolder: deps.overlay.mediaFolder,
      log: deps.overlay.log,
    });
  if (deps.previewUrl !== undefined)
    registerPreviewUrlRoutes(app, deps.previewUrl);
  if (deps.publish !== undefined) registerPublishRoutes(app, deps.publish);
  if (deps.site !== undefined) registerSiteRoutes(app, deps.site, deps.bundle);
  if (deps.diagnostics !== undefined)
    registerDiagnosticsRoutes(app, deps.diagnostics);
  app.notFound((c) => errorJson(c, apiError('not_found', {})));
  return app;
}
