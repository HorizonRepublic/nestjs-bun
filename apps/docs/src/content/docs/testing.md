---
title: Testing
searchTitle: Test a NestJS application with bun test
description: End-to-end tests of a NestJS application with bun test, what works from Jest and Vitest, and the tests that Bun skips without a warning.
---

The Nest chapter [Testing](https://docs.nestjs.com/fundamentals/testing) applies on Bun too, with one addition: pass a `BunAdapter` to `createNestApplication()`. Without it, the test [runs on Express](/first-steps/#a-new-application) if `@nestjs/platform-express` is installed, and you get no warning.

```ts file="testing/cats.e2e.spec.ts" {15-16,25}

```

Give the adapter the same options as in `main.ts`, and add the same middleware and parsers. Otherwise you're testing a different application. [From Express](/coming-to-bun/from-express/) shows two functions that `main.ts` and the tests can share.

`app.inject()` answers a request in the same process. It needs `app.init()`, but no port.

Tell TypeScript about `describe` and `expect`:

```json title="tsconfig.json" {3}
{
  "compilerOptions": {
    "types": ["bun", "bun-types/test-globals"]
  }
}
```

When a test uses `NestFactory.create()`, pass `abortOnError: false`. Otherwise the first startup error ends the whole test run.

## Test file names

The Nest CLI names end-to-end tests `*.e2e-spec.ts`, which `bun test` doesn't look for. Rename them to `*.e2e.spec.ts`, or pass their path with `./` in front:

```sh
bun test ./test/*.e2e-spec.ts
```

:::danger[Warning]
`bun test` does not tell you that it skipped these if it finds other tests. The run is green, but your end-to-end tests never ran.
:::

## Jest and Vitest

Use `bun test`. It has Jest's functions, such as `jest.fn()`, `jest.spyOn()`, `jest.mock()` and fake timers, so most tests run unchanged. `jest.isolateModules()` is missing: see [Migrate from Jest](https://bun.com/docs/guides/test/migrate-from-jest).

Vitest runs on Bun too, with `bunx --bun vitest run`. Without `--bun`, the tests fail with `BunRequiredError`.

Jest itself, started with `bunx --bun jest`, can only run tests that don't load anything from Express. `express`, `express-session`, `morgan` and `@nestjs/platform-express` all fail in it:

```text
TypeError: callSite.getFileName is not a function
```

## Requests to other services

Replace `fetch` for the duration of the test with `jest.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('...'))`.

:::danger[Warning]
`nock` and `msw` do not intercept Bun's `fetch`. The test calls the real service, and you get no error.
:::

## Tests that need a server

`inject()` doesn't go through Bun's server. For the following, use `supertest` as before, or `app.listen(0)` and `fetch()`:

- file ranges
- responses sent in parts, because `inject()` returns a stream as a whole
- `bodyTimeout`
- [gateways](/websockets/gateways/), with Bun's built-in `WebSocket`, which accepts cookies: `new WebSocket(url, { headers: { Cookie } })`
