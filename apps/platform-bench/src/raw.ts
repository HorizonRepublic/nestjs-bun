// The ceiling: the same routes on Bun.serve without Nest
const port = Number(process.argv[2] ?? 4000);

Bun.serve({
  port,
  hostname: '127.0.0.1',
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
