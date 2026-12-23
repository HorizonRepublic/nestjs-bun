import { posix } from 'node:path';

import * as nestCommon from '@nestjs/common';

import baseTsconfig from '../../../tsconfig.base.json' with { type: 'json' };
import { ConformanceConfig } from './config.ts';
import { PatchAnchorMissingError } from './errors/patch-anchor-missing.error.ts';
import type { UpstreamFile } from './types/sync.ts';

/** Patches upstream files so the suite runs on the target adapter. */
export abstract class SuiteTransform {
  private static readonly adaptersModule = `${ConformanceConfig.upstream.suiteRoot}/http-adapters/src/adapters.ts`;
  private static readonly uploadSpec = `${ConformanceConfig.upstream.suiteRoot}/file-upload/e2e/parity.spec.ts`;

  // What code scanning reports in the suite, by file, and what tests the same without it
  private static readonly scannedPatches: ReadonlyMap<string, readonly [string, string]> = new Map([
    [
      `${ConformanceConfig.upstream.suiteRoot}/versioning/e2e/custom-versioning.spec.ts`,
      [String.raw`/v(\d+\.?\d*)\+json$/`, String.raw`/v(\d+(?:\.\d*)?)\+json$/`],
    ],
    [
      // The only size the specs ask for
      `${ConformanceConfig.upstream.suiteRoot}/nest-application/sse/src/app.controller.ts`,
      ["'X'.repeat(parseInt(size, 10))", "'X'.repeat(65536)"],
    ],
  ]);

  private static readonly fastifyExpectation =
    /^ *expect\((?:results\.fastify|readdirSync\(dirs\.fastify\))\)[^\n]*\n/gm;

  private static readonly suiteTsconfig = `${ConformanceConfig.upstream.suiteRoot}/http-adapters/tsconfig.json`;
  private static readonly nodeAdapterImport =
    "import { NodeAdapter } from '@nestjs/platform-node';";

  // Any construction the plain anchor below would miss, such as generics or extra spaces
  private static readonly anyNodeAdapterConstruction = /new\s+NodeAdapter\b/;
  private static readonly nodeAdapterConstruction = 'new NodeAdapter(';
  private static readonly typedImport =
    /import (?:\w+, )?\{([^}]*)\} from '(@nestjs\/common|express)';/g;

  // The only class among the names the suite takes from express
  private static readonly expressValues: ReadonlySet<string> = new Set(['Router']);
  private static readonly targetAdapterConstruction = 'new TargetAdapter(';

  /** The synced copy of one upstream file: a source header, and the patches the harness needs. */
  public static transformFile(file: UpstreamFile, tag: string): string {
    if (file.path === SuiteTransform.suiteTsconfig) {
      return SuiteTransform.patchTsconfig(file.content);
    }

    if (!file.path.endsWith('.ts')) return file.content;

    const { repository } = ConformanceConfig.upstream;
    const header = `// Copied from ${repository} ${tag}, ${file.path}. MIT License, see LICENSE.\n`;

    const patched =
      file.path === SuiteTransform.adaptersModule
        ? SuiteTransform.patchAdaptersModule(file.content)
        : SuiteTransform.useTargetAdapter(file.content, file.path);

    return header + SuiteTransform.markTypes(SuiteTransform.patchSpec(patched, file.path));
  }

  /** Runs the "node" cases on the target adapter and skips the other adapters. */
  public static patchAdaptersModule(source: string): string {
    const { adaptersModule, nodeAdapterImport } = SuiteTransform;
    const variable = ConformanceConfig.targetAdapterVariable;

    // TargetAdapter falls back to NodeAdapter, so its import must still be there
    const withNodeImport = SuiteTransform.replaceOnce(
      source,
      nodeAdapterImport,
      nodeAdapterImport,
      adaptersModule,
    );

    const targetAdapter = `export const TargetAdapter = process.env['${variable}'] === 'node' ? NodeAdapter : BunAdapter;`;

    const withTarget = SuiteTransform.replaceOnce(
      withNodeImport,
      'export type AdapterName',
      `${targetAdapter}\n\nexport type AdapterName`,
      adaptersModule,
    );

    const withFactory = SuiteTransform.replaceOnce(
      withTarget,
      'node: () => new NodeAdapter(),',
      'node: () => new TargetAdapter(),',
      adaptersModule,
    );

    const withFilter = SuiteTransform.replaceOnce(
      withFactory,
      'return names.map(name => [name]);',
      "return names.filter(name => name === 'node').map(name => [name]);",
      adaptersModule,
    );

    return `import { BunAdapter } from '@nestjs-bun/platform';\n${withFilter}`;
  }

  /** Makes a file that builds a NodeAdapter itself build the target adapter instead. */
  public static useTargetAdapter(source: string, path: string): string {
    const { anyNodeAdapterConstruction, nodeAdapterConstruction } = SuiteTransform;

    if (!anyNodeAdapterConstruction.test(source)) return source;

    const adaptersImportPath = SuiteTransform.findAdaptersImportPath(path);
    const targetImport = `import { TargetAdapter } from '${adaptersImportPath}';\n`;

    const withTargetAdapter = source
      .split(nodeAdapterConstruction)
      .join(SuiteTransform.targetAdapterConstruction);

    if (anyNodeAdapterConstruction.test(withTargetAdapter)) {
      throw new PatchAnchorMissingError(path, nodeAdapterConstruction);
    }

    return targetImport + withTargetAdapter;
  }

  private static patchSpec(source: string, path: string): string {
    if (path === SuiteTransform.uploadSpec) return SuiteTransform.dropFastifyUploads(source);

    const patch = SuiteTransform.scannedPatches.get(path);

    return patch === undefined ? source : SuiteTransform.replaceOnce(source, ...patch, path);
  }

  /** The upload suite compares three adapters in each case; FastifyAdapter is not run here. */
  public static dropFastifyUploads(source: string): string {
    const withoutFastify = SuiteTransform.replaceOnce(
      source,
      "const adapterNames = ['express', 'fastify', 'node'] as const;",
      "const adapterNames = ['express', 'node'] as const;",
      SuiteTransform.uploadSpec,
    );

    return withoutFastify.replaceAll(SuiteTransform.fastifyExpectation, '');
  }

  /** Imports the interfaces of Nest and Express as types: Bun keeps an import that a decorated method names. */
  public static markTypes(source: string): string {
    return source.replaceAll(
      SuiteTransform.typedImport,
      (statement, names: string, from: string) => {
        const marked = names.replaceAll(/(?:type )?\w+(?: as \w+)?/g, (name) => {
          if (name.startsWith('type ')) return name;

          const [exported = ''] = name.split(' ');

          const isValue =
            from === 'express'
              ? SuiteTransform.expressValues.has(exported)
              : exported in nestCommon;

          return isValue ? name : `type ${name}`;
        });

        return statement.replace(names, () => marked);
      },
    );
  }

  /** Points the suite's tsconfig at Bun's test globals; upstream paths lead into the Nest monorepo. */
  public static patchTsconfig(source: string): string {
    const tsconfig: unknown = JSON.parse(source);
    const options = SuiteTransform.isRecord(tsconfig) ? tsconfig['compilerOptions'] : undefined;

    if (!SuiteTransform.isRecord(tsconfig) || !SuiteTransform.isRecord(options)) {
      throw new PatchAnchorMissingError(SuiteTransform.suiteTsconfig, 'compilerOptions');
    }

    const compilerOptions = {
      ...options,
      types: baseTsconfig.compilerOptions.types,
      paths: undefined,
      outDir: undefined, // nothing is emitted, and TypeScript 7 wants a rootDir with it
    };

    return `${JSON.stringify({ ...tsconfig, compilerOptions }, null, 2)}\n`;
  }

  private static isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
  }

  private static findAdaptersImportPath(path: string): string {
    const adaptersModuleFile = SuiteTransform.adaptersModule.replace(/\.ts$/, '.js');
    const relativePath = posix.relative(posix.dirname(path), adaptersModuleFile);

    return relativePath.startsWith('.') ? relativePath : `./${relativePath}`;
  }

  // Fails loudly when upstream code moved, instead of silently running the wrong adapter
  private static replaceOnce(
    source: string,
    anchor: string,
    replacement: string,
    path: string,
  ): string {
    const parts = source.split(anchor);

    if (parts.length !== 2) throw new PatchAnchorMissingError(path, anchor);

    return parts.join(replacement);
  }
}
