# Contributing

Thanks for helping. This file covers setup and workflow; code rules live in [CONVENTIONS.md](CONVENTIONS.md).

Both files are short and explicit on purpose. Code is always read by people, so the rules optimize for reading, and they are precise enough for any tool you work with to follow. Use whatever tools help you; you are responsible for every line you submit.

## Setup

- Install [Bun](https://bun.com) 1.5 or newer. Node.js is not needed: every tool in this repository runs on Bun.
- Run `bun install`. It also enables the git hooks in `.githooks/`.

## Repository layout

| Path     | Contents                                                          |
| -------- | ----------------------------------------------------------------- |
| `libs/`  | Published packages, `@nestjs-bun/*`                               |
| `apps/`  | Runnable applications: examples, benchmarks (created when needed) |
| `tools/` | Repository tooling: private `@repo/*` packages, never published   |

Each project is an Nx project. `bunx nx show projects` lists them, `bunx nx graph` shows how they depend on each other. Add every new project to `references` in the root `tsconfig.json` so `typecheck` covers it.

## Commands

Every command runs through `bun run`. Per-project work (tests, builds, package checks) goes through Nx, which caches it and runs projects in dependency order; repository-wide tools (formatting, lint, type-check) run once over the whole tree.

| Command                                         | What it does                                                                                                                     |
| ----------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `bun run verify`                                | What the `Check` job runs: `lint`, `typecheck`, then `test`, `build`, `check-package` and `check-aot`                            |
| `bun run lint`                                  | Check formatting (oxfmt), lint (oxlint, type-aware) and unused code (knip)                                                       |
| `bun run lint:fix`                              | Format and apply lint fixes                                                                                                      |
| `bun run typecheck`                             | Type-check every project with `bun check`                                                                                        |
| `bun run test`                                  | Run tests in every project                                                                                                       |
| `bun run build`                                 | Build every project                                                                                                              |
| `bun run check-package`                         | Build every package and check it with publint and `attw --profile esm-only`                                                      |
| `bunx nx run-many -t check-aot`                 | Check that applications with our packages can be compiled ahead of time                                                          |
| `bunx nx run platform:bench`                    | Run the micro benchmarks                                                                                                         |
| `bunx nx run platform-bench:bench-ecosystem`    | Load applications with popular packages on our adapter, `NodeAdapter` and Express; needs `wrk`, `PACKAGES=helmet,zod` picks some |
| `bun apps/platform-bench/src/lab/main.ts quick` | Prove that every scenario of the [benchmark suite](apps/platform-bench/METHOD.md) works; `run` measures them, which takes hours  |
| `bunx nx run nest-conformance:baseline`         | Run Nest's own suite against the recorded baseline, a separate required check                                                    |

Before opening a pull request, `bun run verify` must pass.

After an update of Nest, the `Conformance` job fails until the copied suite follows. On the branch of the update, run `bun install`, `bunx nx run nest-conformance:sync` and `bunx nx run nest-conformance:baseline:update`, then review which cases the baseline gained or lost.

The `Lowest versions` job checks the types and runs the tests on the lowest version each `peerDependencies` range allows. If it fails, support that version or raise the range.

## Workflow

1. Branch from `main`: `type/short-description`, for example `feat/websocket-backpressure`.
2. Commit with [Conventional Commits](https://www.conventionalcommits.org/): `type(scope): subject`.
   - Types: `feat`, `fix`, `perf`, `refactor`, `docs`, `test`, `build`, `ci`, `chore`, `revert`, `deps`.
   - Scope: the package name without its npm scope (`platform`, `redis`), or an area: `repo` for repository-wide changes, `ci`, `deps`.
   - Subject: imperative mood, starts with a lower-case letter, no trailing period.
   - `deps:` is only for runtime `dependencies` of a published package. Dev dependencies and CI updates are `chore(deps):`.
   - Breaking change: `type(scope)!: subject` and a `BREAKING CHANGE:` footer with the migration.
   - Allowed trailers: `BREAKING CHANGE`, `Refs`, `Closes`.
3. Open a pull request using the template. Keep one logical change per pull request.
   - Keep it under 25 changed files, not counting `bun.lock`; split larger work into a series. Small pull requests get reviewed faster and more thoroughly.
4. Pull requests are squash-merged: the pull request title becomes the commit on `main`, so it follows the same format.

## Git hooks

`bun install` points git at `.githooks/`:

- `pre-commit` checks formatting and lint of staged files.
- `commit-msg` checks the Conventional Commits format and the allowed trailers.

Do not bypass them with `--no-verify`; fix the reported issue instead (`bun run lint:fix`).

## Reviews of pull requests

After each push to a pull request, an automated review by the rules of [REVIEW.md](REVIEW.md) comments on lines and keeps one summary up to date ([.github/review](.github/review)). It approves and blocks nothing itself, but every thread has to be resolved before a merge. After a push it resolves the threads of what is fixed. A finding may be wrong: say in its thread why it does not hold, and resolve the thread yourself. After the first review only new commits are looked at; closing and reopening the pull request asks for a whole one. Drafts and pull requests from forks or bots are left out.

## Performance work

Performance is the main goal of this project. A change to a hot path comes with a benchmark; see [CONVENTIONS.md#performance](CONVENTIONS.md#performance).
