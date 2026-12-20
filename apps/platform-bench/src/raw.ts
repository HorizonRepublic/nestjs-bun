import { readListenAddress } from './listen-address.ts';

// The ceiling: the same routes on Bun.serve without Nest; arguments: <host> <port>
const address = readListenAddress(process.argv);

Bun.serve({
  port: address.port,
  hostname: address.host,
  development: false,
  routes: {
    '/': { GET: () => new Response('ok') },
    '/json': { GET: () => Response.json({ hello: 'world' }) },
    '/users/:id': {
      GET: (request) => {
        const query = new URL(request.url).searchParams;

        return Response.json({ id: request.params.id, q: query.get('q') ?? undefined });
      },
    },
    '/echo': { POST: async (request) => Response.json(await request.json()) },
  },
  fetch: () => new Response(null, { status: 404 }),
});
