---
title: First steps
searchTitle: "NestJS with Bun: a first application"
description: A NestJS application on Bun, from an empty folder or from nest new to a running server, and how to use the Nest documentation with it.
---

To run NestJS on Bun, you write the application as usual and pass it a different adapter. You need [Bun](https://bun.com/docs/installation) 1.5 or newer. It runs TypeScript directly, so there's no build step.

## A new application

```sh
mkdir cats && cd cats
bun init -y
bun add @nestjs/common @nestjs/core @nestjs-bun/platform reflect-metadata rxjs
```

:::note[Notice]
The `@nestjs-bun` packages aren't published yet, so this command won't work until the first release.
:::

NestJS relies on decorators, which you have to turn on in `tsconfig.json`:

```json title="tsconfig.json" {3-4}
{
  "compilerOptions": {
    "experimentalDecorators": true,
    "emitDecoratorMetadata": true
  }
}
```

Create `src/main.ts`:

```ts file="first-steps/main.ts" {18,20}

```

With `new BunAdapter()`, Bun's own server handles the requests. `enableShutdownHooks()` lets requests in progress finish before the process stops, as described in [Graceful shutdown](/production/graceful-shutdown/).

Start the application and open `http://localhost:3000/cats/Tom`:

```sh
bun src/main.ts
```

Bun doesn't check types when it runs a file, so do that in CI:

```sh
bun check
```

:::danger[Warning]
Always pass the adapter. If you forget it and `@nestjs/platform-express` is installed, NestJS starts Express without any warning. To see which adapter is running, check `app.getHttpAdapter().constructor.name`.
:::

From here, you'll probably want [validation](https://docs.nestjs.com/application/validation), [configuration](/running-on-bun/#environment-files) and [testing](/testing/). One thing to watch for with validation: if you import a DTO class [with `import type`](/running-on-bun/#type-imports), nothing is checked.

## A Nest CLI project

`nest new` lets you choose between ES modules and CommonJS, and both run on Bun. It installs Express, so you need to replace the adapter:

```sh
bunx @nestjs/cli new cats --package-manager bun
cd cats
bun remove @nestjs/platform-express
bun add @nestjs-bun/platform
```

Then change three files:

- `src/main.ts`: `NestFactory.create(AppModule, new BunAdapter(), { ... })`, where your existing options become the third argument
- `test/app.e2e-spec.ts`: `createNestApplication(new BunAdapter())`. Rename the file to `app.e2e.spec.ts`, or [`bun test` skips it](/testing/#test-file-names)
- `package.json`: the [scripts](/running-on-bun/), because `nest start` runs Node.js

In a CommonJS project, keep the `bootstrap()` function and `__dirname`. The examples here use top-level `await` and `import.meta`, which are type errors in CommonJS.

## Using the Nest documentation

The [NestJS documentation](https://docs.nestjs.com) applies on Bun too. If a chapter has a note about the Node adapter, follow it. Otherwise follow the Express variant, never the Fastify one. In every case, replace these parts of the examples:

| In the Nest docs                                     | On Bun                                                                          |
| ---------------------------------------------------- | ------------------------------------------------------------------------------- |
| `Request`, `Response`, `NextFunction` from `express` | `BunHttpRequest`, `BunHttpResponse`, `NextFunction` from `@nestjs-bun/platform` |
| `create(AppModule, options)`                         | `create(AppModule, new BunAdapter(), options)`                                  |
| `createNestApplication()`                            | `createNestApplication(new BunAdapter())`                                       |
| `nest start`                                         | `bun src/main.ts`                                                               |

You need neither SWC nor hot reload: Bun runs TypeScript directly, and `bun --watch` restarts the application after a change. The chapter on Cloudflare Workers doesn't apply, since Workers don't run Bun.
