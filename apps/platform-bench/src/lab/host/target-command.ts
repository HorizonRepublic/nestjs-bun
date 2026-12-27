import { join } from 'node:path';

import { ServerBuild } from '../build/server-build.ts';
import { MissingNodeError } from '../errors/missing-node.error.ts';
import type { LabTarget } from '../types/target.ts';
import { NodeBinary } from './node-binary.ts';

/** Writes the command line that starts a target, without the address at its end. */
export abstract class TargetCommand {
  /** Sentry has to be loaded before everything that it follows. */
  private static readonly preloads: Readonly<Record<string, Readonly<Record<string, string[]>>>> = {
    sentry: {
      bun: ['--preload', '@sentry/bun/import'],
      node: ['--import', '@sentry/node/import'],
    },
  };

  public static async build(target: LabTarget, app: string): Promise<string[]> {
    const file = join(ServerBuild.outputFolder, target.file);
    const names = target.platform === undefined ? [app] : [target.platform, app];

    if (target.runtime === 'executable') return [file, ...names];

    const preload = TargetCommand.preloads[app]?.[target.runtime] ?? [];

    return [await TargetCommand.findRuntime(target), ...preload, file, ...names];
  }

  private static async findRuntime({ name, runtime }: LabTarget): Promise<string> {
    if (runtime === 'bun') return process.execPath;

    const node = await NodeBinary.find();

    if (node === null) throw new MissingNodeError(name);

    return node.path;
  }
}
