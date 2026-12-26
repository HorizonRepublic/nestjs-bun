# Conventions

- Everything that can be checked automatically is checked by `bun run lint`, the compiler and the test thresholds, and each finding explains itself. This file covers only what they cannot check.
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
- **Do** name implementations by what distinguishes them: `SomeService` and `BunSomeService`.
- **Do** end file names with their role, for example `*.module.ts`, `*.service.ts`, `*.adapter.ts`, `*.error.ts`, `*.spec.ts`. Files in `types/` are named by topic without a suffix.
- **Do** use camelCase for values and properties, static constants too, and PascalCase for classes and `as const` objects.
- **Do** name a string that carries meaning, such as an event, a header or a mode, also when it is used once. A shared one lives in the class that owns the fact, such as `HttpHeader` or `MediaType`. `typeof` checks and values the compiler checks stay literal.
  Why: the name can be found, and a typo in it does not compile.

## Types

- **Do** keep exported types out of implementation files. Each module has a `types/` folder with one file per topic, such as `types/options.ts` or `types/events.ts`, and no `index.ts`.
  Why: a class file shows behavior only, and the folder stays small without one huge types file.
- **Do** name object types instead of writing them inline in signatures and fields. A short function type, such as `() => void`, gets a name on its second use.
  Why: a named type is documented once, reused and easy to find.
- **Do** model an internal finite set (states, protocol codes, dispatch kinds) as an `as const` object with numeric values and a type of the same name, kept together in one `types/` file.
- **Do** type values that users write in options by hand as a named union of string literals: `type Compression = 'gzip' | 'none'`.
  Why: readable in configs, JSON and logs; option parsing is not a hot path. Map the string to an internal numeric value once, at startup.
- **Do** derive types that describe Bun's values from Bun's own declarations (`Bun.SocketAddress`, `Pick<Bun.Server<undefined>, 'requestIP'>`, `ReturnType<Headers['toJSON']>`) instead of declaring look-alikes.
  Why: when Bun changes a type, the type check fails at once instead of our copy drifting silently.

- **Avoid** `satisfies`; use an explicit type annotation. Use `satisfies` only when no annotation can express the type.

## Design

### Don't repeat yourself

DRY is about knowledge, not similar-looking lines: every fact, rule and decision has exactly one home.

- **Do** extract on the second occurrence of the same knowledge: a constant, a message, a type, a validation rule, a piece of protocol logic.
- **Do** keep a single source of truth and derive the rest: types from `as const` objects, option defaults from one object, error messages from the error class.
- **Do** put shared code in the lowest module that all its users already depend on; never copy it into a sibling.
- **Never** hardcode a value that something else owns. A dependency version or release tag is read from the installed package (`package.json`); a port, host, path or URL lives in one named constant or config and is passed to whatever needs it. No literal copies, no repeated defaults.
  Why: Renovate and people update the owner; a copy goes stale without anyone noticing. Test fixtures are the only exception.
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
- **Do** encapsulate state: members are `private` and `readonly` unless something outside needs them; no public mutable fields.
- **Do** talk to direct collaborators only; avoid reaching through chains such as `a.b.c.do()`.
- **Do** validate configuration in the constructor or at startup and fail fast.
- **Do** group stateless helpers of one domain as static methods of an abstract class named after it: `MediaType.resolve(type)`. Outside of tests and entry scripts, a module holds classes and types only.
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

## Errors

- **Do** write messages that say what failed and what to do next, with the identifiers needed to find the cause: `Route "GET /users/:id" is registered twice; remove one of the handlers.`
- **Never** put secrets, tokens, header values or request bodies into error messages or logs.

## Comments and documentation

Code explains itself first; comments add what the code cannot say.

- **Prefer** a short comment above each class and method: one or two sentences on what it is for, not how it works. Recommended for contributors, not required.
- **Prefer** TSDoc on the public API: a summary, non-obvious parameters, and an `@example`.
- **Do** end the TSDoc of everything an `index.ts` exports with `@publicApi`, as Nest does. What lacks it may change in any release.
- **Do** state the reason in words or name the symbol you mean. **Never** point comments at plans, specs or other documents outside the repository's code; commit trailers and pull requests may link issues.
  Why: those references rot and mean nothing to a reader without access to them.
- **Do** put the full link to the issue of another project next to code that works around its bug.
  Why: whoever updates the dependency can check whether the workaround may go.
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
- **Do** optimize for the JIT first; code must also work, not win, when compiled ahead of time (`bun build --compile --aot`).
  Why: under load the JIT is as fast as AOT or faster; AOT is chosen for its startup and memory.
- **Do** read decorator metadata once, at bootstrap, and keep the result in fields or a `Map`; never call `Reflect.getMetadata` per request.
  Why: a metadata lookup costs several times a `Map` lookup.
- **Do** keep call sites monomorphic: a hot function receives objects of one shape.
  Why: a call site that sees many shapes runs about 2 times slower.
- **Avoid** enabling global guards, pipes and interceptors by default in adapters; let applications opt in.
  Why: each enhancer adds per-request work; together they cost 15–20% of throughput in our measurements.
- **Prefer** precomputed `Response` objects for fixed endpoints such as health checks.
- `try`/`catch` and getters cost nothing measurable on Bun 1.5; there is no need to avoid them.
- **Prefer** specializing hot paths at startup: pick a ready-made implementation for the actual configuration once instead of branching on options per call. Generate code at build time if variants are many.
  Why: the hot path becomes a small function with no option checks.
- **Avoid** `eval`, `new Function` and runtime transpiling in library code.
  Why: it opens a way to inject code, and in an AOT executable such code runs in the interpreter.
- **Do** consider native code (Rust through N-API, `bun:ffi`) for CPU-heavy work. Keep it only when a benchmark shows the gain is larger than the cost of crossing the boundary and converting data.
- **Do** compare alternatives side by side: when a hot path has more than one reasonable implementation, benchmark them and keep the benchmark next to the code.
- **Avoid** synchronous I/O outside of startup.
- **Do** add or update a [mitata](https://github.com/evanwashere/mitata) benchmark in the project's `bench/` folder when a pull request changes a hot path.
- Numbers from personal machines are for exploration only and are not comparable between people. Regressions are judged only by the benchmark job in CI, which runs after a merge to `main`.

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

- **Do** put integration tests in the project's `test/` folder; unit tests live next to the module they test.
- **Do** split tests by domain: one spec file per unit or topic, such as `__tests__/router.spec.ts` and `__tests__/router-params.spec.ts`.
  Why: small files are easier to read, review and run on their own than one file with every case.
- **Do** name the system under test `sut` and mark steps with `// Given`, `// When`, `// Then`.
- **Do** order tests inside a `describe`: happy path, edge cases, errors.
- **Do** restore mocks after each test: `afterEach(() => jest.restoreAllMocks())`.
- **Do** add tests with new code; coverage thresholds are checked automatically.
- **Prefer** integration tests for infrastructure code and unit tests for pure logic and for error paths that integration tests cannot reach.
- **Do** test behaviour through the public contract: inputs, returned values, HTTP responses, thrown errors. Never assert private state or the order of internal calls.
  Why: such tests survive refactoring and fail only when behaviour breaks.
- **Do** make sure a test can fail: break the code it covers once and watch it go red. A test that asserts only that a mock was called proves nothing.
- **Do** wait for what happens, such as an event or the call of a handler, not for a time. Listen on `127.0.0.1` with port 0.
  Why: a slow machine makes a fixed pause too short, and on all addresses another program may answer on the same port.
- **Prefer** real objects and small fakes over mocks; mock only boundaries such as the network, time and the file system.
- **Do** apply [DRY](#dont-repeat-yourself) to tests: on the second occurrence, move setup, fixtures, builders and fakes into the project's `src/testing/` folder; helpers that several projects need go into a shared private package in `tools/`.
  Why: test helpers grow fast, and a copy that drifts makes tests disagree about what valid input is.
- **Do** keep each test readable on its own: the body shows Given, When and Then; plumbing hides behind helpers named after what they set up (`givenAppWithRoute()`), not how.
