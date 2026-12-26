# Packages of the ecosystem

Which packages work with `BunAdapter`, and what some of them need. Each was tried in a small application of its own, with its usual features, errors and many requests at once, and compared with the same application on Express and Node.js: in December 2026, with NestJS 12.7 and Bun 1.5.0, on macOS and with local servers in place of real services. Not on the list means not tried, not that it does not work.

## Work as they are

| For                       | Packages                                                                                                                                                                                                                                                                                                                |
| ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Official: requests        | `@nestjs/authentication`, `authorization`, `idempotency`, `webhooks`, `storage`, `i18n`, `mcp`, `ai`, `passport`, `jwt`, `swagger`, `serve-static`, `throttler`, `terminus`, `graphql` with `apollo` but for [subscriptions](integrations.md#graphql-subscriptions)                                                     |
| Official: everything else | `@nestjs/schedule`, `event-emitter`, `cqrs`, `cache-manager`, `bullmq`, `axios`, `mapped-types`, `mongoose`, `typeorm`, `drizzle`, `locks`, `outbox`, `workflows`, `resilience`, `mail`, `testing`, `devtools-integration`, `microservices` over TCP, Redis, NATS, MQTT, RabbitMQ and gRPC, also in hybrid applications |
| Databases                 | TypeORM, Prisma, Drizzle with `pg` or `postgres`, Kysely, MikroORM, Mongoose, `typeorm-transactional`, `@nestjs-cls/transactional`, `nestjs-paginate`, `nestjs-typeorm-paginate`, `@dataui/crud`                                                                                                                        |
| Validation and context    | `class-validator`, `class-transformer`, `nestjs-zod`, ArkType and Valibot by Nest's Standard Schema, `@ts-rest/nest`, `@orpc/nest`, `nestjs-trpc`, `nestjs-cls`, `nestjs-i18n`, `nestjs-request-context`                                                                                                                |
| Middleware                | `helmet`, `cookie-parser`, `express-session` with `connect-redis`, `cookie-session`, `morgan`, `cors`, `hpp`, `csrf-csrf`, `express-rate-limit`, `connect-timeout`, `express-basic-auth`, `http-proxy-middleware` for HTTP                                                                                              |
| Signing in                | `passport` with `local`, `jwt`, `custom`, `http-bearer`, `google-oauth20`, `github2` and `openidconnect`, `openid-client`, `jwks-rsa`, `better-auth` with `@thallesp/nestjs-better-auth`, `@casl/ability`, `nest-keycloak-connect`                                                                                      |
| Files and pages           | `multer` with Nest's interceptors, `multer-s3`, `nestjs-form-data`, `formidable`, `sharp`, `ejs`, `hbs`, `handlebars`, `pug`, `eta`, streams of `react-dom/server`, `@scalar/nestjs-api-reference`, `@nestjs-modules/mailer`                                                                                            |
| Logs and metrics          | `nestjs-pino`, `nest-winston`, `@willsoto/nestjs-prometheus`, `@sentry/nestjs`: see [Sentry](integrations.md#sentry)                                                                                                                                                                                                    |
| APIs and language models  | `ai` of Vercel, `@modelcontextprotocol/sdk`, `@rekog/mcp-nest`, `@graphql-yoga/nestjs`, `dataloader`                                                                                                                                                                                                                    |
| Queues and brokers        | `bullmq` with `ioredis` or the client of Bun, `@golevelup/nestjs-rabbitmq`, `@nest-lab/throttler-storage-redis`                                                                                                                                                                                                         |

Some name only Nest 11 in their peer dependencies, such as `nestjs-zod`, and run on 12 all the same.

## Need a step

| Package                                                            | Step                                                                                                                                                                      |
| ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@nestjs/config` and others that read `.env`                       | Start with `bun --no-env-file`, see [Moving an application](../guides/migration.md#what-bun-does-differently)                                                             |
| TypeORM, MikroORM and Sequelize with entities that name each other | `Relation<User>`, `Rel<User>`, see there                                                                                                                                  |
| `sequelize-typescript`                                             | Name the type of `declare` properties: `@Column(DataType.STRING) declare name: string`                                                                                    |
| `drizzle-orm` 0.45 with `bun-sql`                                  | It writes `json` and `jsonb` as texts, which queries like `meta->>'plan'` do not find: take `node-postgres`                                                               |
| Filters for errors of `Bun.sql`                                    | The code of Postgres, such as `23505`, is in `errno`, not in `code`                                                                                                       |
| `stripe`, webhooks                                                 | `await stripe.webhooks.constructEventAsync(...)`: `constructEvent()` refuses every event on Bun                                                                           |
| `@nestjs/http-client` with a proxy or a certificate of its own     | `dispatcher` has no effect on Bun: give a `fetch` that passes on `proxy` or `tls`                                                                                         |
| `@nestjs/elasticsearch`                                            | `ElasticsearchModule.register({ node, Connection: HttpConnection })`, from `@elastic/elasticsearch`                                                                       |
| `@nestjs/bull`, clients for gRPC and Kafka                         | `import type` for `Job`, `Queue`, `ClientGrpc`, `ClientKafkaProxy`                                                                                                        |
| `express-openid-connect`                                           | It asks for `req.accepts()`. Before it: `app.use((req, _res, next) => { req.accepts = (...types) => accepts(req).types(...types); next(); })`, with the `accepts` package |
| `nunjucks`                                                         | See [Views](views.md)                                                                                                                                                     |
| `@nestia/core`                                                     | `preload = ["@ttsc/unplugin/bun-register"]` in `bunfig.toml`                                                                                                              |
| `nestjs-command`                                                   | It has no entry for `import`: load it with `createRequire()`                                                                                                              |
| OpenTelemetry, Datadog                                             | No spans or no names of routes for requests, see [Traces](integrations.md#traces)                                                                                         |
| Jest, Vitest                                                       | `bunx --bun jest`, `bunx --bun vitest run`                                                                                                                                |
| `nock`, `msw`                                                      | They do not see the `fetch` of Bun, so a request goes out: replace `globalThis.fetch` in the test                                                                         |
| `@golevelup/ts-jest`, `@suites/unit`                               | Their mocks fail in `bun test`: run Jest or Vitest on Bun                                                                                                                 |

## Do not work

| Package                                                                        | Instead                                              |
| ------------------------------------------------------------------------------ | ---------------------------------------------------- |
| `@nestjs/mercurius`, plugins of Fastify                                        | `@nestjs/apollo` or `@graphql-yoga/nestjs`           |
| An Express application within ours, such as the board of `@bull-board/express` | Run it on a port of its own                          |
| `http-proxy-middleware` for WebSocket                                          | A proxy in front, as Bun gives nobody the raw socket |
| `@opentelemetry/instrumentation-nestjs-core`                                   | Spans of your own                                    |
