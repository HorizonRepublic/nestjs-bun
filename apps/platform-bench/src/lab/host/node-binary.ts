import { delimiter, join, resolve } from 'node:path';

/** The real Node.js of a machine. */
interface NodeInstallation {
  readonly path: string;
  readonly version: string;
}

/**
 * Finds Node.js, if there is one.
 *
 * Why: scripts that Bun runs see a `node` that is Bun itself, and it would be measured twice.
 */
export abstract class NodeBinary {
  /** Set to a path when Node.js is not on the PATH. */
  public static readonly variable = 'BENCH_NODE';

  private static readonly question =
    'console.log(process.versions.bun === undefined ? process.versions.node : "")';

  public static async find(): Promise<NodeInstallation | null> {
    const folders = (process.env['PATH'] ?? '').split(delimiter);
    const chosen = process.env[NodeBinary.variable];
    const paths = chosen === undefined ? folders.map((folder) => join(folder, 'node')) : [chosen];

    for (const path of new Set(paths)) {
      // oxlint-disable-next-line no-await-in-loop -- the first one on the PATH wins
      const version = await NodeBinary.readVersion(path);

      // Absolute, as servers start in another folder
      if (version !== '') return { path: resolve(path), version };
    }

    return null;
  }

  private static async readVersion(path: string): Promise<string> {
    if (!(await Bun.file(path).exists())) return '';

    const run = await Bun.$`${path} -e ${NodeBinary.question}`.nothrow().quiet();

    return run.exitCode === 0 ? run.text().trim() : '';
  }
}
