import type { BunRequest } from 'bun';

import type { ListenAddress } from '../../types/listen-address.ts';
import { LabContent } from '../content/lab-content.ts';
import { UnknownLabNameError } from '../errors/unknown-lab-name.error.ts';
import { BareContent } from './bare-content.ts';
import { BareGateways } from './bare-gateways.ts';
import { LabFiles } from './lab-files.ts';

type BareHandler = (request: BunRequest) => Response | Promise<Response>;

type BareRoutes = Record<string, Partial<Record<'GET' | 'POST', BareHandler>>>;

/** The ceiling: the scenarios on `Bun.serve` alone, written as its guide shows. */
export abstract class BareApps {
  private static readonly builders: Readonly<
    Record<string, () => BareRoutes | Promise<BareRoutes>>
  > = {
    core: () => BareApps.buildCore(),
    content: () => BareApps.buildContent(),
    events: () => ({
      '/events': {
        GET: () => new Response(BareContent.openEvents(), { headers: BareContent.eventHeaders }),
      },
    }),
    routes: () => BareApps.buildRoutes(),
    upload: () => ({
      '/upload': {
        POST: async (request) =>
          BareApps.create(await BareContent.describeUpload(request.formData())),
      },
    }),
    zod: async () => BareApps.buildItems(),
    sqlite: async () => BareApps.buildStore(),
  };

  public static async start(name: string, address: ListenAddress): Promise<void> {
    if (BareGateways.has(name)) {
      await BareGateways.start(name, address);

      return;
    }

    const buildRoutes = BareApps.builders[name];

    if (buildRoutes === undefined) {
      throw new UnknownLabNameError('application', name, Object.keys(BareApps.builders));
    }

    Bun.serve({
      hostname: address.host,
      port: address.port,
      development: false,
      routes: await buildRoutes(),
      fetch: (request) => BareApps.refuse(request),
    });
  }

  private static refuse(request: Request): Response {
    const { pathname } = new URL(request.url);

    return Response.json(BareContent.describeMissing(request.method, pathname), {
      status: BareContent.notFound,
    });
  }

  private static create(body: unknown): Response {
    return Response.json(body, { status: BareContent.created });
  }

  private static buildCore(): BareRoutes {
    const list = LabContent.buildList();

    return {
      '/text': {
        GET: () => new Response(LabContent.text, { headers: { 'Content-Type': 'text/plain' } }),
      },
      '/json': { GET: () => Response.json({ ...LabContent.greeting }) },
      '/list': { GET: () => Response.json(list) },
      '/users/:id': {
        GET: ({ params, url }) =>
          Response.json({ id: params['id'], q: new URL(url).searchParams.get('q') ?? undefined }),
      },
      '/echo': { POST: async (request) => BareApps.create(await request.json()) },
    };
  }

  private static buildContent(): BareRoutes {
    const largePath = LabFiles.readLargePath();

    return {
      '/file': { GET: () => new Response(Bun.file(largePath)) },
      '/stream': {
        GET: () =>
          new Response(BareContent.openParts(), {
            headers: { 'Content-Type': 'application/octet-stream' },
          }),
      },
    };
  }

  private static buildRoutes(): BareRoutes {
    const entries = Array.from({ length: LabContent.routeCount }, (_, index) => {
      const show: BareHandler = ({ params }) => Response.json({ entry: index, id: params['id'] });

      return [`/${LabContent.buildRoutePath(index)}/:id`, { GET: show }] as const;
    });

    return Object.fromEntries(entries);
  }

  private static async buildItems(): Promise<BareRoutes> {
    const { itemSchema } = await import('./item-schema.ts');

    return {
      '/items': {
        POST: async (request) => BareApps.create(itemSchema.parse(await request.json())),
      },
    };
  }

  private static async buildStore(): Promise<BareRoutes> {
    const { CatStore } = await import('./cat-store.ts');
    const store = new CatStore();

    return {
      '/cats/:id': { GET: ({ params }) => Response.json(store.find(Number(params['id']))) },
    };
  }
}
