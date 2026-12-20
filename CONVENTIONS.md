# Conventions

- Lint enforces most rules and explains each finding (`bun run lint`). This file covers only what lint cannot check, plus the few lint rules that shape how code is designed.
- TypeScript style not covered here follows the [Google TypeScript Style Guide](https://google.github.io/styleguide/tsguide.html). Where lint or this file disagrees with the guide, lint and this file win.
- **Do** is required. **Prefer** is the default; deviate only with a reason. **Avoid** needs a stated reason in the code or the pull request. **Never** has no exceptions. A short **Why** follows where the reason is not obvious.

## Readability

Code should read like a description of what it does.

- **Do** give a condition a named boolean when it has three or more operands, mixes `&&` and `||`, or its meaning is not obvious from the operands: `const canRetry = attempt < maxAttempts && isIdempotent && !aborted; if (canRetry) …`. A plain `a && b` stays inline.
  Why: the name states the intent; the reader does not have to evaluate the expression.
- **Do** build nested calls, templates and `map`/`join` chains in named steps.
  Why: each step gets a name and can be read on its own.
- In [hot paths](#performance), skip a named step that costs an allocation or an extra pass; keep the expression inline with a one-line comment.

## Naming

- **Do** use plain developer words. Methods are verbs that name the action: `buildHeaders`, `fromConfig`.
- **Avoid** the `I` prefix on interfaces and types.
  Why: TypeScript types are structural, so the name should say what a thing is for, not how it is declared. Name implementations by what distinguishes them: `SomeService` and `BunSomeService`.
- **Do** use kebab-case file names with a role suffix, for example `*.module.ts`, `*.service.ts`, `*.adapter.ts`, `*.error.ts`, `*.spec.ts`. Files in `types/` are named by topic without a suffix.
- **Do** use camelCase for values and properties and PascalCase for types, classes and `as const` objects.

## Types

- **Do** keep exported types out of implementation files. Each module has a `types/` folder with one file per topic, such as `types/options.ts` or `types/events.ts`, and no `index.ts`.
  Why: a class file shows behavior only, and the folder stays small without one huge types file.
- **Do** use `interface` for object shapes; lint enforces it.
- **Do** name types instead of writing them inline in signatures and fields.
  Why: a named type is documented once, reused and easy to find.
- **Do** model an internal finite set (states, protocol codes, dispatch kinds) as an `as const` object with **numeric** values and a type of the same name; **avoid** `enum` and string values. Lint rejects `enum`, and rejects non-numeric values when the type sits next to the object, so keep the pair together in one `types/` file.

  ```ts
  const Transport = { Http: 0, WebSocket: 1 } as const;
  type Transport = (typeof Transport)[keyof typeof Transport];
  ```

  Why: plain numbers, no compiler-generated enum code; numbers are smaller to store and send and compare as integers. For logs, map the value to a name where it is printed.

- **Do** type values that users write in options by hand as a named union of string literals: `type Compression = 'gzip' | 'none'`.
  Why: readable in configs, JSON and logs; option parsing is not a hot path. Map the string to an internal numeric value once, at startup.

- **Avoid** `satisfies`; use an explicit type annotation. Use `satisfies` only when no annotation can express the type.

## Design

### Don't repeat yourself

DRY is about knowledge, not similar-looking lines: every fact, rule and decision has exactly one home.

- **Do** extract on the second occurrence of the same knowledge: a constant, a message, a type, a validation rule, a piece of protocol logic.
- **Do** keep a single source of truth and derive the rest: types from `as const` objects, option defaults from one object, error messages from the error class.
- **Do** put shared code in the lowest module that all its users already depend on; never copy it into a sibling.
- **Avoid** merging code that only looks alike but changes for different reasons.
  Why: a shared abstraction over unrelated knowledge couples modules that should evolve apart.

### Object-oriented design

- **Do** give each class one responsibility, one reason to change. Prefer several small classes over one large one.
- **Do** depend on abstractions across module boundaries: inject the abstract class, not the implementation (see [Services](#services-and-dependency-injection)).
- **Prefer** composition over inheritance. Inherit only from the abstract class that defines a service; keep hierarchies one level deep.
- **Do** keep abstract classes small and focused: a consumer depends only on what it uses.
- **Do** honour the contract in every implementation, including the errors it throws, so implementations are interchangeable.
- **Prefer** adding a new class (a strategy registered in the module) over adding another branch on a kind or a flag.
  Why: new behaviour arrives without editing code that already works.
- **Do** write an access modifier on every class member and parameter property (`public`, `protected`, `private`), and `override` on every member that overrides a base member; lint and the compiler enforce both.
- **Do** encapsulate state: members are `private` and `readonly` unless something outside needs them; no public mutable fields.
- **Do** talk to direct collaborators only; avoid reaching through chains such as `a.b.c.do()`.
- **Do** validate configuration in the constructor or at startup and fail fast.
- **Prefer** module-level pure functions for stateless helpers, and injectable classes for anything with state, configuration or more than one implementation.
  Why: pure functions cost nothing at runtime and inline well in hot paths; classes give state and substitution a home.
- **Avoid** static mutable state and singletons outside dependency injection.

## Services and dependency injection

- **Do** use an abstract class as the injection token of a service. It may hold shared implementation; implementations extend it.

  ```ts
  export abstract class SomeService {
    public abstract doSomething(input: SomeInput): Promise<SomeResult>;
  }

  @Injectable()
  export class BunSomeService extends SomeService { … }

  // in the module
  { provide: SomeService, useClass: BunSomeService }
  ```

  Why: one symbol is the injection token, the static type and the runtime type of the instance (`instanceof SomeService` works), and it keeps working with decorator metadata.

- **Do** import injected classes as values, never with `import type`.
  Why: `import type` erases the class, and Nest can no longer resolve the dependency.

## Errors

- **Do** put each error class in its own file: `errors/<name>.error.ts`.
- **Avoid** `throw new Error(…)`: throw a specific error class.
  Why: callers can handle errors by class, and messages stay consistent.
- **Do** write messages that say what failed and what to do next, with the identifiers needed to find the cause: `Route "GET /users/:id" is registered twice; remove one of the handlers.`
- **Never** put secrets, tokens, header values or request bodies into error messages or logs.

## Comments and documentation

Code explains itself first; comments add what the code cannot say.

- **Prefer** a short comment above each class and method: one or two sentences on what it is for, not how it works. Recommended for contributors, not required.
- **Prefer** TSDoc on the public API: a summary, non-obvious parameters, and an `@example`.
- **Do** state the reason in words or name the symbol you mean. **Never** reference tickets, issues, pull requests, plans or other documents outside the repository's code in code comments; lint rejects ticket keys and issue references. Commit trailers and pull requests may link issues.
  Why: those references rot and mean nothing to a reader without access to them.
- **Avoid** restating the code, history ("was", "used to") and decorative dividers.
- **Do** use generic names in documentation examples (`SomeService`, `doSomething`); third-party API names stay real.

## Logging

- **Do** log through Nest's `Logger` with the class name as context.
- **Avoid** logging in hot paths, except errors. Guard debug and verbose output with a level check so the message is not built when the level is off.
  Why: formatting a log line allocates even when nothing is printed.
- **Do** log events, not narration: one line per meaningful event (started, listening, connection lost), with identifiers, not payloads.

## Performance

Throughput and latency are the reason this project exists. A hot path is code that runs per request, per message or per frame.

- **Avoid** per-call allocations in hot paths: closures, temporary arrays and objects, spread, rest parameters, `bind`.
  Why: allocation and garbage collection dominate the cost of short handlers.
- **Do** keep object shapes stable: assign every field in the constructor, in the same order; **avoid** `delete` and adding fields later.
  Why: JavaScriptCore optimizes code for a known object structure and falls back when it changes.
- **Prefer** Bun's native APIs over userland implementations and over Node.js compatibility APIs.
- **Prefer** specializing hot paths at startup: generate the code for the actual configuration once (with `Bun.Transpiler` or a generated function) instead of branching on options per call. Generated code is built only from our own configuration, never from request data.
  Why: the JIT sees a small monomorphic function with no option checks.
- **Do** consider native code (Rust through N-API, `bun:ffi`) for CPU-heavy work. Keep it only when a benchmark shows the gain is larger than the cost of crossing the boundary and converting data.
- **Do** compare alternatives side by side: when a hot path has more than one reasonable implementation, benchmark them and keep the benchmark next to the code.
- **Avoid** synchronous I/O outside of startup.
- **Do** add or update a [mitata](https://github.com/evanwashere/mitata) benchmark in the project's `bench/` folder when a pull request changes a hot path.
- Numbers from personal machines are for exploration only and are not comparable between people. Regressions are judged only by the benchmark job in CI on fixed hardware.

### Tools

| Tool                                           | Shows                                                                                 |
| ---------------------------------------------- | ------------------------------------------------------------------------------------- |
| `bun --cpu-prof-md`                            | CPU profile as a Markdown report: hot functions, call tree                            |
| `bun --heap-prof-md`                           | Heap snapshot summary as Markdown                                                     |
| `bun --inspect`                                | WebKit inspector: debugger, profiler, heap                                            |
| [`bun:jsc`](https://bun.com/reference/bun/jsc) | JIT state: `numberOfDFGCompiles`, `reoptimizationRetryCount`, `describe`, `heapStats` |
| `BUN_JSC_reportCompileTimes=1`                 | Which JIT tier compiled each function                                                 |
| `BUN_JSC_dumpDisassembly=1`                    | Machine code of compiled functions                                                    |

`BUN_JSC_*` options are JavaScriptCore internals: use them for investigation only, they change between releases.

### Modern JavaScript

Bun ships current ECMAScript, and newer is not automatically faster: measure.

- **Prefer** modern built-ins in cold code when they read better: iterator helpers, `Set` methods (`union`, `intersection`), `Object.groupBy`, `Promise.withResolvers`, `Map.prototype.getOrInsertComputed`, `using` for cleanup.
- **Prefer** built-ins that replace userland work: `Uint8Array.fromBase64`, `Uint8Array.prototype.toBase64` / `toHex`, `RegExp.escape`, `Error.isError`, `Promise.try`.
- **Avoid** callback chains in hot paths (`filter().map().reduce()`, iterator helpers, `getOrInsertComputed` with a closure): write a plain loop or explicit `get`/`set`.
  Why: in our measurements on Bun 1.5, a plain loop ran about 5 times faster than an array chain, iterator helpers were slower than both, and `getOrInsertComputed` was about 2 times slower than `get` plus `set`.

## Dependencies

- **Prefer** no runtime dependencies. Peer dependencies are `@nestjs/*`, `reflect-metadata` and `rxjs`. A new runtime dependency needs a reason in the pull request.
- **Do** support the latest NestJS major only.

## Public API

- **Do** export only through the package entry, `src/index.ts`, and the `exports` map in `package.json`. Deep imports are not supported.
- **Do** mark a breaking change as described in [CONTRIBUTING.md](CONTRIBUTING.md#workflow) and explain the migration.
- Versions follow [semver](https://semver.org). Before 1.0, a minor release may break the API and a patch release never does; every break comes with a migration note.
- Packages support the Bun version in their `engines` field and every newer release. Raising the minimum Bun version is a breaking change.

## Testing

- **Do** run tests with `bun test`, using the global test API (`describe`, `it`, `expect`, `jest.fn()`, `jest.spyOn()`).
  Why: the lint rules for focused tests and tests without assertions only recognize the globals, not imports from `bun:test`.
- **Do** put unit tests in the `__tests__` folder of the module they test, as `*.spec.ts`; lint enforces the location. Integration tests go in the project's `test/` folder.
- **Do** split tests by domain: one spec file per unit or topic, such as `__tests__/router.spec.ts` and `__tests__/router-params.spec.ts`.
  Why: small files are easier to read, review and run on their own than one file with every case.
- **Do** name the system under test `sut` and mark steps with `// Given`, `// When`, `// Then`.
- **Do** order tests inside a `describe`: happy path, edge cases, errors.
- **Do** restore mocks after each test: `afterEach(() => jest.restoreAllMocks())`.
- **Do** assert rejections with an explicit message or class: `await expect(promise).rejects.toThrow(SomeError)`.
- **Do** keep at least 90% line and function coverage per package (`bun test --coverage`); new code comes with its tests.
- **Prefer** integration tests for infrastructure code and unit tests for pure logic and for error paths that integration tests cannot reach.
