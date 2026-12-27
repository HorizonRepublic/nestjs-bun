const { hardwareConcurrency: length } = navigator;

const workers = Array.from({ length }, () =>
  Bun.spawn(['bun', 'src/main.ts'], {
    stdio: ['ignore', 'inherit', 'inherit'],
  }),
);

const stop = () => {
  for (const worker of workers) worker.kill();
};

process.on('SIGTERM', stop);
process.on('SIGINT', stop);

// When one has crashed, all stop, and the platform starts the container again
await Promise.race(workers.map(({ exited }) => exited));
stop();

const codes = await Promise.all(workers.map(({ exited }) => exited));

process.exit(Math.max(...codes));
