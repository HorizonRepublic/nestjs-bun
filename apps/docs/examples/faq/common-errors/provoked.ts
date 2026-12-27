/** What a reader sees when code fails: its output, without colors. */
export abstract class Provoked {
  private static readonly folder = new URL('../../', import.meta.url).pathname;
  private static readonly bun = Bun.argv[0] ?? 'bun';

  /** Code that the type checker would refuse, so it is no file of its own. */
  public static async byCode(code: string): Promise<string> {
    const { bun, folder } = Provoked;

    return Provoked.byCommand(
      [bun, 'run', '-'],
      folder,
      `import 'reflect-metadata';\n${code}`,
    );
  }

  public static async byFile(file: string, cwd: string): Promise<string> {
    return Provoked.byCommand([Provoked.bun, Provoked.folder + file], cwd);
  }

  public static async byCommand(
    command: string[],
    cwd: string,
    input = '',
  ): Promise<string> {
    const { HOME, PATH } = Bun.env;

    const process = Bun.spawn(command, {
      cwd,
      stdin: new Blob([input]),
      stdout: 'pipe',
      stderr: 'pipe',
      // Nothing else of this shell: by some variables Bun words its errors for tools
      env: { HOME, PATH, NO_COLOR: '1' },
    });

    const outputs = await Promise.all([
      new Response(process.stdout).text(),
      new Response(process.stderr).text(),
    ]);

    return outputs.join('');
  }
}
