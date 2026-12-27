const folder = new URL('../../', import.meta.url).pathname;

/** Runs the client of a page against an example, and gives what the reader sees in the terminal. */
export const runClient = async (
  file: string,
  port: number,
  env: Record<string, string> = {},
): Promise<string> => {
  await using client = Bun.spawn(
    [
      process.execPath,
      `--tsconfig-override=${folder}tsconfig.json`,
      `--preload=${folder}websockets/support/client-port.ts`,
      folder + file,
    ],
    {
      stdin: 'ignore',
      stderr: 'inherit',
      env: { ...Bun.env, NO_COLOR: '1', EXAMPLE_PORT: String(port), ...env },
    },
  );

  return (await client.stdout.text()).trimEnd();
};
