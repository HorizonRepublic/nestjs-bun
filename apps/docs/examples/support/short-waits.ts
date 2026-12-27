// Loaded before an example that waits for seconds: the same waits, fifty times shorter
const shorter = 50;
const { sleep } = Bun;
const { setTimeout: start } = globalThis;

Object.assign(Bun, { sleep: async (ms: number) => sleep(ms / shorter) });

Object.assign(globalThis, {
  setTimeout: (run: () => void, ms = 0, ...rest: []) =>
    start(run, ms / shorter, ...rest),
});
