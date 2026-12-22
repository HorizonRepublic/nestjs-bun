# AOT and JIT

Run apps that use `@nestjs-bun/platform` on Bun's JIT (`bun src/main.ts`). This is the mode the package is optimized and benchmarked for.

An executable compiled ahead of time (`bun build --compile --aot src/main.ts`) is supported too: the example app in `apps/platform-example` runs the same end-to-end suite in both modes on every pull request.

## When AOT is worth it

- **It does not make requests faster.** A plain route costs about the same CPU time in both modes, and routes with interceptors were clearly slower under AOT in our micro benchmarks.
- **It starts faster and takes less memory.** That suits containers with a tight memory limit, scale-to-zero and command-line tools.

Measure your own app before choosing AOT for anything else.

## Reading micro benchmarks

`bunx nx run platform:bench` prints the time of each benchmark under the JIT.

- They compare implementations of the same step; they do not predict how fast a whole app runs.
- Every bench file also measures an empty benchmark, and its time is subtracted from the file's rows.
- Each request benchmark creates a new `Request`, because Bun caches the URL and headers of a request after the first read; reusing one request would measure only the cached path.
- CI runs them after each merge to `main`, against the previous commit, twice in turns. A row is marked `slower` only when both new runs are over 10% slower than both old ones.

## Before publishing numbers

Numbers from a developer laptop are not published. Published numbers come from Linux machines, with the load generator on a separate machine, and state the method and raw data.
