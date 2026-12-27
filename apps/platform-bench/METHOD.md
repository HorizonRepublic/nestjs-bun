# How the numbers are made

`src/lab` measures the same application on every HTTP adapter for Nest, on Bun and on Node.js. It also measures servers without Nest, which show the ceiling. This page explains how each number is made and what it does not tell you.

## Run it

```sh
bun install --frozen-lockfile
cd apps/platform-bench
bun src/lab/main.ts doctor   # what this machine has
bun src/lab/main.ts quick    # some minutes: does every scenario work here?
bun src/lab/main.ts plan     # how long would a run take?
bun src/lab/main.ts run      # everything, five rounds
```

The numbers go to `results/<time>.json`, which is saved after each measurement. The report next to it is made from that file alone. A run never overwrites an earlier file. `quick` exits with an error if a scenario doesn't work.

| Command                            | What it does                                                                                                                 |
| ---------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `list`                             | lists every scenario, group and target                                                                                       |
| `run --resume <file>`              | continues an interrupted run, then repeats invalid rounds; the only other options it takes are `--agent` and `--max-minutes` |
| `report <file> --baseline <name>`  | writes the report again, compared against another target                                                                     |
| `compare <before> <after> [--all]` | shows which differences are larger than the spread                                                                           |
| `agent`                            | starts and measures servers for the load side on [another machine](#two-machines)                                            |

| Option                           | Default for `run`   |                                                                  |
| -------------------------------- | ------------------- | ---------------------------------------------------------------- |
| `--scenarios`, `--targets`       | all                 | comma-separated names; a group such as `ws` works too            |
| `--rounds`                       | 5                   | `compare` needs 4 or more                                        |
| `--warmup`, `--duration`         | 5, 10               | seconds                                                          |
| `--server-cores`, `--load-cores` | not bound           | for example `0-1` and `2-3`; Linux only                          |
| `--load-threads`                 | 2                   | wrk threads, or processes of the built-in generator              |
| `--nice`                         | none                | applies to the servers and the load                              |
| `--memory-limit`                 | none                | MB; a server that takes more is killed, and its round is invalid |
| `--min-free-memory`              | 1024                | MB; the run stops when less is free (Linux)                      |
| `--max-minutes`                  | no limit            | the run stops before the limit and can be resumed                |
| `--generator`                    | `auto`              | `wrk` if it is installed, otherwise `built-in`                   |
| `--connections`, `--rate`        | set by the scenario | one value for all scenarios                                      |
| `--max-clients`                  | set by the scenario | upper limit for the number of socket and event clients           |
| `--seed`                         | 1                   | determines the order of targets                                  |
| `--output`                       | `results/`          |                                                                  |

Point `BENCH_NODE` to Node.js when it isn't on your PATH. Without Node.js, its three targets are left out.

## What happens in one measurement

1. The server starts in its own process, for this scenario only. No other route has been compiled or left garbage behind.
2. One request is sent, and its status, headers and whole body are compared with what the scenario expects.
3. Idle memory is read.
4. The server is warmed up, then measured under the same load.
5. In some scenarios, the same happens again at a fixed rate.
6. After a pause, memory is read, one more answer is checked, and the server is stopped.

A round goes through all scenarios and targets before the next one begins, and the order of the targets changes each time.

**A wrong answer never counts as a fast one.** A measurement is invalid if a check fails, any request fails, or the server exits. With wrk, it's also invalid if the number of bytes received is more than 2% above or below what the answers should add up to. Event clients have to receive the events that were due, of which a tenth may be late or missing. The report leaves out the numbers of an invalid measurement and gives the reason.

## Why it works this way

- **Two kinds of load.** A closed loop sends the next request only after an answer. That finds the highest throughput, but the latency it measures is that of a queue, and when the server stalls, the requests stop too (coordinated omission). So latency comes from a second phase at a fixed rate. There, each request is due at a set moment, and its latency counts from that moment even if no connection is free. All connections take turns, and there are never more of them than requests per second, because servers close a connection that stays silent for a few seconds.
- **The rate is low, and the same for every target.** With a rate set to a share of each target's own limit, a slow one would get an easier task. A target that can't keep up gets no latency at that rate, and a warning says so.
- **wrk for full load, where it's installed.** It's written in C and needs only a small part of a core for a load that costs the server a whole one. Generators on Node.js are often slower than the servers here. The script we give wrk runs only before and after the load, except with pipelining, where it hands over each batch. wrk adds samples to its latency for pauses it didn't see. Because of that and the closed loop, its latency is only good for comparison.
- **Our own generator for the rest**: the fixed rate, sockets, events, and machines without wrk. It compares every body byte for byte, while wrk only sees the status, which is why we also count the bytes it receives. Nor does wrk report a request that is never answered. After wrk, our generator therefore loads the server for half a second and waits for every answer, though a server that loses one very rarely can still slip through. At a fixed rate, one process loops without sleeping, because timers are late by a millisecond or more.
- **Whole rounds in a changing order.** Noisy neighbours, heat and the CPU clock change over minutes. Rounds spread that over all targets, and no target always follows the same one. The same seed gives the same order again.
- **Medians with the lowest and the highest round, no averages.** Five rounds are too few for more. `compare` counts a difference only if the rounds of the two sides don't overlap and the medians differ by at least 2%. The threshold is 10% for all latency at a fixed rate, for p99 and p99.9 at full load, and for "CPU % while quiet". Even between equal servers, a difference shows up by chance in about 1 of 100 numbers with five rounds, and 3 of 100 with four. Hundreds of numbers will include some of these. Measure again whatever matters to you.
- **The noise is recorded** for each round: steal time, CPU time of other processes, load average, and how busy the generator was. The report flags suspicious measurements but does not drop them: it lists each warning with a count and its scenarios.
- **One build for all.** Bun bundles the servers once, and Bun and Node.js run the same JavaScript. Packages stay outside the bundle, except ours, which are published as a single file too.

## Fairness

- Every adapter gets the same application, answers, package versions and validation. `NODE_ENV` is `production`, and only errors and warnings are logged.
- Every adapter is set up as its guide shows, with its defaults. Uploads use the interceptor that belongs to the platform.
- Node.js has a different JavaScript engine. Its targets answer "what if I change the runtime", not "which adapter is better".
- Servers without Nest do less: no modules, no injection, no pipes. They show how much room for improvement is left, and are skipped where a scenario is about Nest or its packages.
- Nest loads `@nestjs/microservices` and `@nestjs/websockets` if it finds them, and in this repository it does. That makes start time and idle memory higher for all adapters than in an application without them. Do not compare the executables with `bun-adapter` to the last megabyte, because they are built without `@nestjs/microservices`.
- The database is `node:sqlite` everywhere, because both runtimes have it. It's in memory, so no disk is measured.
- To broadcast over WebSocket, each adapter uses the loop from the Nest guide, while `Bun.serve` uses `publish()`.

## What each number means

| Number                    | How it is measured                                                                                        | What it does not tell you                                            |
| ------------------------- | --------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| per second                | correct answers during the load, divided by its duration; for a broadcast, received messages              | what an application with a real database reaches                     |
| CPU us each               | CPU time of the server process, user and system, divided by the number of answers                         | time the kernel spends on behalf of others, such as in interrupts    |
| cores used                | the same CPU time, divided by the duration                                                                | how it scales with more processes                                    |
| p50 to p99.9 at rate      | from the moment a request was due until its answer                                                        | latency over a real network or near the limit                        |
| p50 to p99.9 at full load | from sending the request to its answer, in a closed loop                                                  | how long a user waits: it is the length of the queue                 |
| start ms                  | from the start of the process to the first correct answer; the first start is left out                    | how long a start from a cold disk takes                              |
| MB idle, peak, after      | resident memory; the peak comes from the kernel on Linux, and from samples elsewhere                      | how much is really needed: garbage collectors hold on to free memory |
| KB per client             | resident memory at the end of the load time minus idle memory, divided by the number of connected clients | kernel memory used for the connections                               |
| CPU % while quiet         | CPU time of the server while clients send nothing, divided by the duration                                |                                                                      |

The `connect` scenarios open a limited number of connections, since each closed one keeps its port for a while. On macOS, a run also pauses now and then until enough ports are free.

## Which machine to use

- **Good**: a dedicated machine with a fixed clock (`governor` is `performance`), or two on the same network. Bind each side to its own cores, for example `--server-cores 0-1 --load-cores 2-3` if you have four. Giving the server a single core measures something else, because Bun and Node.js run the garbage collector and the compiler on threads of their own.
- **Usable for comparison only**: a virtual server with shared cores. Check the steal time, run more rounds, and trust CPU time per request more than requests per second.
- **Not for numbers**: a laptop, a machine in use, or CI runners.

Results from two different machines are not comparable. `compare` shows which code each file was measured with and lists what else differs: the machines, the versions, the generators, the load of each scenario, and the options for time and limits. It also names the targets, scenarios and numbers that only one file has. It does not mention a different number of rounds or another seed.

### wrk

`sh scripts/build-wrk.sh` builds wrk from source into `~/.local/bin` without root. It needs git, make, perl, unzip and a C compiler.

To see whether the generator is the bottleneck, look at "Reasons to doubt" in the report. Then run the same scenario with `--load-threads` doubled. If the throughput grows, the generator was the limit.

### Two machines

Both machines need the same commit. The agent only starts targets from the catalog. The load side contacts it every minute, and after five minutes without a request the agent stops the server. A run started with an agent can only be resumed with one.

```sh
# on the machine of the servers, whose address in the private network is 10.0.0.2
bun src/lab/main.ts agent --servers 10.0.0.2

# on the machine of the load: a way to the agent, then the run
ssh -N -L 4500:127.0.0.1:4500 user@10.0.0.2 &
bun src/lab/main.ts run --agent http://127.0.0.1:4500
```

Without SSH, have the agent listen on the private network with `--listen 10.0.0.2`, and set the same `BENCH_AGENT_TOKEN` of 16 characters or more on both sides. Use a private network, because the connection is not encrypted and the servers under test have no protection at all.

## Known weaknesses of such benchmarks

- Small answers without a database show the cost of the framework, which is rarely what limits a real application. An adapter can only change that part. Don't expect the same ratio in your application.
- When the load comes from the same machine as the server, the two share caches and memory, even with bound cores.
- Five rounds in one night say nothing about another night. Repeat a run before you publish it.
- Pipelining (`text-pipelined`) gives the largest numbers of all, but browsers and proxies do not use it.
