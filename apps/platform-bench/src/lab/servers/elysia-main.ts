import { Elysia } from 'elysia';

import { ListenAddressArgs } from '../../listen-address.ts';
import { LabContent } from '../content/lab-content.ts';
import { UnknownLabNameError } from '../errors/unknown-lab-name.error.ts';
import { BareContent } from './bare-content.ts';
import { LabFiles } from './lab-files.ts';
import { ParentWatch } from './parent-watch.ts';

const { created, notFound } = BareContent;

const addCore = (app: Elysia): void => {
  const list = LabContent.buildList();

  app
    .get('/text', () => LabContent.text)
    .get('/json', () => ({ ...LabContent.greeting }))
    .get('/list', () => list)
    .get('/users/:id', ({ params, query }) => ({ id: params.id, q: query['q'] }))
    .post('/echo', ({ body, status }) => status(created, body));
};

const addPassing = (app: Elysia, count: number): void => {
  for (let index = 0; index < count; index++) {
    app.onBeforeHandle(() => undefined);
  }

  addCore(app);
};

const builders: Readonly<Record<string, (app: Elysia) => void | Promise<void>>> = {
  core: addCore,
  noop: (app) => {
    addPassing(app, 1);
  },
  'noop-ten': (app) => {
    addPassing(app, 10);
  },
  content: (app) => {
    const largePath = LabFiles.readLargePath();

    app
      .get('/file', () => Bun.file(largePath))
      .get(
        '/stream',
        () =>
          new Response(BareContent.openParts(), {
            headers: { 'Content-Type': 'application/octet-stream' },
          }),
      );
  },
  events: (app) => {
    app.get(
      '/events',
      () => new Response(BareContent.openEvents(), { headers: BareContent.eventHeaders }),
    );
  },
  routes: (app) => {
    for (let index = 0; index < LabContent.routeCount; index++) {
      app.get(`/${LabContent.buildRoutePath(index)}/:id`, ({ params }) => ({
        entry: index,
        id: params['id'],
      }));
    }
  },
  upload: (app) => {
    app.post(
      '/upload',
      async ({ request, status }) =>
        status(created, await BareContent.describeUpload(request.formData())),
      { parse: 'none' },
    );
  },
  zod: async (app) => {
    const { itemSchema } = await import('./item-schema.ts');

    app.post('/items', ({ body, status }) => status(created, body), { body: itemSchema });
  },
  sqlite: async (app) => {
    const { CatStore } = await import('./cat-store.ts');
    const store = new CatStore();

    app.get('/cats/:id', ({ params }) => store.find(Number(params.id)));
  },
};

// Arguments: <application> <host> <port>
const [, , appName = ''] = process.argv;
const { host, port } = ListenAddressArgs.read(process.argv);
const addRoutes = builders[appName];

if (addRoutes === undefined) {
  throw new UnknownLabNameError('application', appName, Object.keys(builders));
}

const app = new Elysia();

app.onError(({ code, request, status }) =>
  code === 'NOT_FOUND'
    ? status(notFound, BareContent.describeMissing(request.method, new URL(request.url).pathname))
    : undefined,
);

await addRoutes(app);
ParentWatch.start();
app.listen({ hostname: host, port, development: false });
