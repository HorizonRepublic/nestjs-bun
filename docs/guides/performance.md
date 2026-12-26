# Performance

`BunAdapter` is fast without any option. What decides about the speed of an application is mostly what runs for each request: the database, validation, tokens and logs. So measure first, with your own routes and data, on the kind of machine that serves them.

## In the application

- **Avoid request-scoped providers on busy routes.** Nest builds them, and all that depends on them, again for each request. `AsyncLocalStorage`, or nestjs-cls on top of it, gives services the current user while they stay singletons: [Data of the current request](../notes/request-data.md).
- **Choose a validator that compiles its schemas**, such as [ArkType](https://arktype.io), above all for bodies with lists. Nest has `StandardSchemaValidationPipe` for ArkType, Zod, Valibot and every other library with that interface. The adapter does not care which one you take.
- **Return a text or an object, not a stream**, when the answer is small and known at once.
- **Send files with `sendFile()`**, or as a `StreamableFile` of `createReadStream()`: Bun reads them itself.
- **Run only the middleware a route needs.** `consumer.apply(check).forRoutes('admin')` costs other routes less than `app.use(check)` with a test of the path inside.
- **`broadcast()` and `publish()` of a gateway** write a message once for all clients, a loop over them once for each.
- **Select only the columns you need**, and prepare queries that run often. That usually counts more than all the rest on this page.

## Around it

- **Keep connections open** between the proxy and the application; opening one for each request costs more than a simple request itself. How: [Deployment](deployment.md#behind-a-proxy).
- **Let the proxy or a CDN compress answers and serve static files.** JavaScript is busy with one thing at a time, and compression keeps it busy.
- **Use more processes** once one core is full: [Deployment](deployment.md#several-processes).
- **Run on Bun's JIT**, as `bun src/main.ts` does. An executable compiled ahead of time starts faster, but serves no faster: [AOT and JIT](../notes/aot-and-jit.md).

## Fast routes

Routes run in a faster way when the package knows the installed version of Nest. With another version they run in the usual way, and one line in the log says so; nothing else changes. After an update of Nest, look for that line, and for a newer version of this package.

`new BunAdapter({ fastRoutes: false })` switches them off, to find out whether they are behind a problem.

## Measuring

- Set `NODE_ENV=production`, and warm the application up for some seconds: Bun compiles code while it runs.
- Run the load generator on another machine, or it takes the processor from the application.
- Compare the time of the processor per request, not only requests per second, and repeat each run.
- Check that answers are right and none failed; an error is often the fastest answer.
