# Order of middleware

Middleware and routes run in the order they were added, as in Express and on Nest's Node adapter. Middleware protects only the routes that come **after** it.

For the routes of controllers that is nearly always so: `app.use()`, `app.enableCors()` and `consumer.apply()` come before them, as Nest adds the routes when the application starts. Two cases to watch:

- **Swagger**. `SwaggerModule.setup()` adds its routes at once. Middleware added later, also that of `consumer.apply()`, does not run for the documentation. To protect it, call `app.use('/docs', check)` first.
- **`app.use()` after `app.init()` or `app.listen()`** does not run for the routes that are there already.

When a route calls `next()` and a later route takes over, the middleware between the two runs first.
