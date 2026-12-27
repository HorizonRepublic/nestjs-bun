import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';

import { LabContent } from '../content/lab-content.ts';
import { BuildFailedError } from '../errors/build-failed.error.ts';

/**
 * Bundles the servers once per run.
 *
 * Why: Node.js reads no decorators of TypeScript, and our packages are published as one file,
 * while the workspace has their sources. So all targets run the same built JavaScript.
 */
export abstract class ServerBuild {
  public static readonly projectFolder: string = join(import.meta.dir, '../../..');
  public static readonly outputFolder: string = join(ServerBuild.projectFolder, 'dist/lab');

  private static readonly serversFolder = join(import.meta.dir, '../servers');
  private static readonly workspacePackage = /^@(?:nestjs-bun|repo)\//;

  private static readonly entries = [
    'nest-main.ts',
    'bare-main.ts',
    'hono-main.ts',
    'elysia-main.ts',
  ];

  // Nest looks for it and does without; it would ask for clients of every message broker
  private static readonly optionalPackage = '@nestjs/microservices';

  // Machine code is made while the program runs (JIT) or at build time (AOT)
  private static readonly executables: Readonly<Record<string, string[]>> = {
    'executable-jit': [],
    'executable-aot': ['--aot'],
  };

  public static async run(withExecutables: boolean): Promise<void> {
    await mkdir(ServerBuild.outputFolder, { recursive: true });
    await Bun.write(join(ServerBuild.outputFolder, LabContent.fileName), LabContent.buildFile());
    await ServerBuild.bundleServers();

    if (!withExecutables) return;

    for (const [name, flags] of Object.entries(ServerBuild.executables)) {
      // oxlint-disable-next-line no-await-in-loop -- each takes all cores for itself
      await ServerBuild.compile(name, flags);
    }
  }

  private static async bundleServers(): Promise<void> {
    const { dependencies = {}, devDependencies = {} }: PackageManifest = await Bun.file(
      join(ServerBuild.projectFolder, 'package.json'),
    ).json();

    const installed = Object.keys({ ...dependencies, ...devDependencies });

    const build = await Bun.build({
      entrypoints: ServerBuild.entries.map((name) => join(ServerBuild.serversFolder, name)),
      outdir: ServerBuild.outputFolder,
      target: 'node',
      format: 'esm',
      splitting: true,
      external: [
        'bun',
        'bun:*',
        ...installed.filter((name) => !ServerBuild.workspacePackage.test(name)),
      ],
      throw: false,
    });

    if (!build.success) {
      const reasons = build.logs.map(({ message }) => message);

      throw new BuildFailedError('the servers', reasons.join('\n'));
    }
  }

  private static async compile(name: string, flags: string[]): Promise<void> {
    const outfile = join(ServerBuild.outputFolder, name);

    const run =
      await Bun.$`${process.execPath} build --compile ${flags} --external ${ServerBuild.optionalPackage} ${join(ServerBuild.serversFolder, 'executable-main.ts')} --outfile ${outfile}`
        .cwd(ServerBuild.projectFolder)
        .nothrow()
        .quiet();

    if (run.exitCode !== 0) throw new BuildFailedError(name, run.stderr.toString());
  }
}

interface PackageManifest {
  readonly dependencies?: Record<string, string>;
  readonly devDependencies?: Record<string, string>;
}
