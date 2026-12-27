---
title: Running on Bun
searchTitle: Run NestJS with Bun instead of Node.js
description: What Bun does differently from Node.js in a NestJS project, from type imports to .env files.
---

Bun runs your TypeScript files directly. You start `src/main.ts` instead of `dist/main.js`, [in production](/production/deployment/) too. In a project that comes from the Nest CLI, change the scripts:

```json title="package.json"
{
  "scripts": {
    "start": "bun src/main.ts",
    "start:dev": "bun --watch src/main.ts",
    "start:debug": "bun --inspect --watch src/main.ts",
    "start:prod": "bun src/main.ts",
    "test": "bun test"
  }
}
```

`nest start` still runs Node.js, and fails with `BunRequiredError`. Don't use `bun --hot`: it never closes the old application, so its timers and connections stay alive. To set breakpoints in an editor, see [Debugger](https://bun.com/docs/runtime/debugger).

ES modules and CommonJS both work, and you can keep your imports the way they are: `./app.module`, `./app.module.js` or `./app.module.ts`.

## Type imports

Bun compiles each file on its own, so it can't tell whether an imported name is a class or a type. NestJS needs the classes in constructors and decorated methods at runtime, which makes the kind of import matter:

| You import                                          | Write         | Otherwise                                                      |
| --------------------------------------------------- | ------------- | -------------------------------------------------------------- |
| an interface or a type, such as `RawBodyRequest`    | `import type` | the application fails to start: `Export named '...' not found` |
| a class that NestJS injects                         | `import`      | `Nest can't resolve dependencies`                              |
| a DTO class for `@Body()`, `@Query()` or `@Param()` | `import`      | the DTO is not validated                                       |

`bun check` lists every type that is missing `import type`, as long as `isolatedModules` or `verbatimModuleSyntax` is on in `tsconfig.json`.

:::danger[Warning]
Never import a DTO with `import type`. `ValidationPipe` then has no class to check against, and lets every body through without an error.
:::

## Where Bun looks for tsconfig.json

Bun looks for `tsconfig.json` in the folder you start it from, not next to `main.ts`. Started from another folder, it misses the decorator options and the application fails to start:

```text
TypeError: undefined is not an object (evaluating 'descriptor.value')
```

This happens in monorepos and in systemd services. Pass the application's folder:

```sh
bun --cwd=apps/api src/main.ts
```

Bun only reads `extends` if it's a string, and ignores an array such as `["./base.json"]`. With an array, repeat both decorator options in the file itself.

:::danger[Warning]
With `experimentalDecorators` but without `emitDecoratorMetadata`, the application does start. But its injected services are `undefined` at the first call, and `ValidationPipe` lets every body through.
:::

## Environment files

Bun [reads `.env` files](https://bun.com/docs/runtime/environment-variables) before your code runs. This changes two things for `@nestjs/config`:

- Values from `.env` win over the files in `envFilePath`, because they look like shell variables.
- Bun replaces `$word` in a value with the variable of that name. The password `pa$word` becomes `pa`.

To leave the files to `@nestjs/config`, start with `bun --no-env-file src/main.ts`, or turn them off for every start:

```toml title="bunfig.toml"
env = false
```

Otherwise, escape the dollar sign with a backslash: `pa\$word`.

## Enums in parameters

A parameter typed as a numeric enum stays a string, because Bun does not know that the enum's values are numbers. Convert it with a pipe:

```ts file="running-on-bun/size.controller.ts" region="controller" {4}

```

In a DTO, put `@Type(() => Number)` from `class-transformer` above the property.

## Entities that import each other

A cat has an owner, and an owner has cats. In a circular dependency like this, one of the two classes does not exist yet when the other needs it. The application fails to start with `Cannot access 'Owner' before initialization`. Wrap the type in TypeORM's `Relation`:

```ts file="running-on-bun/cat.entity.ts" {2,15}

```

In MikroORM the helper is called `Rel`. Import either one with `import type`. A list such as `cats: Cat[]` doesn't need a helper.

Services that inject each other fail in the same way, even with `forwardRef()`. Declare `type WrapperType<T> = T` and use `WrapperType<OwnersService>` as the type in the constructor, as in [the Nest example](https://docs.nestjs.com/recipes/swc#common-pitfalls).

## Nest CLI plugins

The `@nestjs/swagger` and `@nestjs/graphql` plugins only run inside `nest build`. Without them, a DTO that has no `@ApiProperty()` is empty in Swagger. Either write the decorators yourself, or let the Nest CLI compile the code and have Bun run the result:

```sh
nest start --watch --exec bun
```

Only in that case does production need a build: `nest build`, then `bun dist/main.js`. Run `bun add -d typescript@6` as well, because the Nest CLI needs TypeScript 6 and `bun init` installs 7.
