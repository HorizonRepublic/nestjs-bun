# Testing without a server

`app.inject()` answers a request in the same process, without a port. It takes what `inject()` of Nest's Fastify and Node adapters takes; the application only has to be initialized.

```ts
const app = moduleRef.createNestApplication<NestBunApplication>(new BunAdapter());

await app.init();

const response = await app.inject({ method: 'POST', url: '/cats', payload: { name: 'Tom' } });

expect(response.statusCode).toBe(201);
expect(response.json()).toEqual({ id: 1, name: 'Tom' });
```

A request can also be built call by call: `await app.inject().get('/cats').query({ page: 2 })`.

Differences from `light-my-request`:

- `simulate`, `signal`, `server`, `Request`, `validate` and `payloadAsStream` throw.
- The answer has no `raw` and no `trailers`, and `end()` takes no callback.
- A `URL` object as `url` is asked for as it stands, host and query included.
- A GET or HEAD carries no body, as with `Bun.serve`.
- A header given as a list arrives joined with commas, as from a real client.
- An answer sent in parts has a `content-length`; a server sends it chunked, without one, unless it is small and all there at once.
- `bodyTimeout` does not apply: a payload stream that never ends keeps the request waiting.
- A `Range` header has no effect on a `StreamableFile`; a server answers it.
- `headers['set-cookie']` is a list, also for one cookie; `cookies` has them parsed.
- `content-length` is what the application has set, also when a server would correct it.
- There is no default `user-agent`.
- Requests of WebSocket and Socket.IO gateways are not answered: those need a server.
