import { plugin } from 'bun';

// Loaded before a client of a page: it connects to the example that runs, not to port 3000
plugin({
  name: 'client-port',
  setup: (build) => {
    build.onLoad({ filter: /client\.ts$/ }, async ({ path }) => ({
      loader: 'ts',
      contents: (await Bun.file(path).text()).replaceAll(
        'localhost:3000',
        `localhost:${Bun.env['EXAMPLE_PORT']}`,
      ),
    }));
  },
});
