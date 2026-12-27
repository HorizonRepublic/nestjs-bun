import { Hono } from 'hono';
import type { MiddlewareHandler } from 'hono';

import { ListenAddressArgs } from '../../listen-address.ts';
import { LabContent } from '../content/lab-content.ts';
import { UnknownLabNameError } from '../errors/unknown-lab-name.error.ts';
import { BareContent } from './bare-content.ts';
import { LabFiles } from './lab-files.ts';
import { ParentWatch } from './parent-watch.ts';

type AppBuilder = (app: Hono) => void | Promise<void>;

const { created, notFound } = BareContent;

const addCore = (app: Hono): void => {
  const list = LabContent.buildList();

  app.get('/text', (context) => context.text(LabContent.text));
  app.get('/json', (context) => context.json({ ...LabContent.greeting }));
  app.get('/list', (context) => context.json(list));

  app.get('/users/:id', (context) =>
    context.json({ id: context.req.param('id'), q: context.req.query('q') }),
  );

  app.post('/echo', async (context) => context.json(await context.req.json(), created));
};

const pass: MiddlewareHandler = async (_context, next) => {
  await next();
};

const addPassing = (app: Hono, count: number): void => {
  for (let index = 0; index < count; index++) {
    app.use(pass);
  }

  addCore(app);
};

const builders: Readonly<Record<string, AppBuilder>> = {
  core: addCore,
  noop: (app) => {
    addPassing(app, 1);
  },
  'noop-ten': (app) => {
    addPassing(app, 10);
  },
  content: (app) => {
    const largePath = LabFiles.readLargePath();

    app.get('/file', () => new Response(Bun.file(largePath)));

    app.get('/stream', (context) =>
      context.body(BareContent.openParts(), {
        headers: { 'Content-Type': 'application/octet-stream' },
      }),
    );
  },
  events: (app) => {
    app.get('/events', (context) =>
      context.body(BareContent.openEvents(), {
        headers: BareContent.eventHeaders,
      }),
    );
  },
  routes: (app) => {
    for (let index = 0; index < LabContent.routeCount; index++) {
      app.get(`/${LabContent.buildRoutePath(index)}/:id`, (context) =>
        context.json({ entry: index, id: context.req.param('id') }),
      );
    }
  },
  upload: (app) => {
    app.post('/upload', async (context) =>
      context.json(await BareContent.describeUpload(context.req.formData()), created),
    );
  },
  zod: async (app) => {
    const { itemSchema } = await import('./item-schema.ts');

    app.post('/items', async (context) =>
      context.json(itemSchema.parse(await context.req.json()), created),
    );
  },
  sqlite: async (app) => {
    const { CatStore } = await import('./cat-store.ts');
    const store = new CatStore();

    app.get('/cats/:id', (context) => context.json(store.find(Number(context.req.param('id')))));
  },
};

// Arguments: <application> <host> <port>
const [, , appName = ''] = process.argv;
const { host, port } = ListenAddressArgs.read(process.argv);
const addRoutes = builders[appName];

if (addRoutes === undefined) {
  throw new UnknownLabNameError('application', appName, Object.keys(builders));
}

const app = new Hono();

await addRoutes(app);

app.notFound((context) =>
  context.json(BareContent.describeMissing(context.req.method, context.req.path), notFound),
);

ParentWatch.start();
Bun.serve({ fetch: app.fetch, hostname: host, port, development: false });
