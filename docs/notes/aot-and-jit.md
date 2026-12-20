# AOT and JIT

An app that uses `@nestjs-bun/platform` can run on Bun's JIT (`bun src/main.ts`) or as an executable compiled ahead of time (`bun build --compile --aot src/main.ts`). Both are supported and tested: the example app in `apps/platform-example` runs the same end-to-end suite in each mode on every pull request.

## What each mode is good at

- **AOT** starts in a fraction of the JIT's time, uses less memory and keeps latency tails steady, because nothing is compiled or re-optimized while requests are served. It suits containers with a memory limit, scale-to-zero and autoscaling, and any service that cares about p99.
- **The JIT** compiles while the app runs, guided by the types it actually sees. In a long-running process whose time goes into a few tight loops (parsing, encoding, number crunching) that specialization can beat compiled code.

A request through Nest touches many functions once, allocates and collects garbage, so it looks more like the AOT case than like a tight loop. Measure your own app before choosing.

## Reading micro benchmarks

`bunx nx run platform:bench` prints each benchmark under the JIT and in an AOT executable.

- Micro benchmarks repeat one small function millions of times, which is the JIT's best case. They compare implementations of the same step; they do not predict how fast a whole app runs in either mode.
- mitata builds its measuring loop from a string, and an AOT executable interprets such code. Every bench file therefore also measures an empty benchmark, and its time is subtracted from the file's rows in each mode.
- Each request benchmark creates a new `Request`, because Bun caches the URL and headers of a request after the first read; reusing one request would measure only the cached path.

## Before publishing numbers

Numbers from a developer laptop are not published. Published numbers come from Linux machines, with the load generator on a separate machine, and state the method and raw data.
