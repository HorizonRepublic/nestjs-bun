/** Runs a file of tests that know only URLs against an application that is running. */
export abstract class Contract {
  public static async run(file: string, baseUrl: string): Promise<string> {
    const process = Bun.spawn([Bun.argv[0] ?? 'bun', 'test', file], {
      cwd: new URL('../', import.meta.url).pathname,
      env: { ...Bun.env, NO_COLOR: '1', BASE_URL: baseUrl },
      stdout: 'pipe',
      stderr: 'pipe',
    });

    // The report goes to stderr
    const [report] = await Promise.all([
      new Response(process.stderr).text(),
      process.exited,
    ]);

    return report;
  }
}
