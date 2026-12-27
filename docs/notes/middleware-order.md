# Order of middleware

Middleware and routes run in the order they were added, as in Express and on Nest's Node adapter. Middleware protects only the routes that come **after** it.

For the routes of controllers that is nearly always so: `app.use()`, `app.enableCors()` and `consumer.apply()` come before them, as Nest adds the routes when the application starts. Cases to watch:

- **Swagger**. `SwaggerModule.setup()` adds its routes at once. Middleware added later, also that of `consumer.apply()`, does not run for the documentation. To protect it, call `app.use(['/docs', '/docs-json', '/docs-yaml'], check)` first: the last two are paths of their own, which `/docs` alone leaves open.
- **Routes added before the start** through `app.getHttpAdapter()` are always asked before the controllers, whatever else is set. A catch-all such as `/{*any}` there hides every controller, so add it after `app.init()`.
- **`app.use()` after `app.init()` or `app.listen()`** does not run for the routes that are there already, only for what they leave. That comes before the 404 of Nest here, while on Node Nest answers first: a fallback for a single-page application added so late has to leave out the paths of your API.
- **Routes added after `app.init()`** through `app.getHttpAdapter()` take what the controllers leave, whatever comes first by its path. On Node they are never asked for a path that Nest itself answers with a 404; here they are, so let a fallback such as `{*any}` leave out the paths of your API.
- **`enableCsrfProtection()` and `useSecurityHeaders()`** come before all middleware, whatever you call first: they see the headers as sent, and a request that they refuse carries no CORS headers. Behind a proxy that changes `Host`, name your pages in `trustedOrigins`.

When a route calls `next()` and a later route takes over, the middleware between the two runs first.

## Errors

Middleware with four arguments gets the errors of what was added before it, as in Express, and before the exception filters do:

```ts
app.use((error: Error, req: Request, res: Response, next: NextFunction) => {
  metrics.count(error.name);
  next(error); // on to the next one, and at last to the exception filters
});
```

- `next()` without an error means it is dealt with: the request goes on with what was added after this middleware, **the route included**. Never do that with the error of a check that keeps strangers out.
- It gets the errors of a hook set by `setOnRequestHook()` too. With `next()` the request then goes on to its route, so a hook that refuses clients needs middleware that answers them, or passes the error on.
- Added before the application starts, it gets no errors of controllers, guards and pipes, nor what middleware of `consumer.apply()` throws. Use an exception filter for those. Added after `app.init()`, it also gets what the filters throw again or pass on, but for the 404 of an unknown path.
- Each `app.useBodyParser()` reads bodies where it is called. The parsers for JSON and forms that you do not set yourself come last, when the application starts: middleware before that may read such a body itself. They are there also when you add parsers of Express by `app.use()`, where Node leaves them out; `bodyParser: false` does so here.
- Errors of the body are what `body-parser` gives: a `SyntaxError` with `status`, `type` and `body` for broken JSON, or `limit` and the sizes for a body that is too large. Some sizes are missing, so do not count on them: `received` of a compressed body that is too large once it is unpacked, and all of a body whose client left, or that middleware has read in part. `body` is not listed when the error is logged. They come here only after `app.useBodyParser('json')`, called before this middleware. Without it the body is read when the application starts, after your own middleware.
- A request whose URL cannot be read, as `/%zz`, goes straight to the exception filters. So does one that a hook of `registerSecurityHook()` has refused, or middleware that calls `next()` would let it in.
