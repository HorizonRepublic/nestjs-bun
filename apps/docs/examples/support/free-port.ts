// Loaded before an example: it listens on a free port instead of 3000, and tells which
const { serve } = Bun;

const serveAnywhere = (
  options: Parameters<typeof serve>[0],
): ReturnType<typeof serve> => {
  const server = serve(Object.assign(options, { port: 0 }));

  process.stdout.write(`@@${server.port}\n`);

  return server;
};

Object.assign(Bun, { serve: serveAnywhere });
