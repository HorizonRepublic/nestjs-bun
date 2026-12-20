import { posix } from 'node:path';

import { targetAdapterVariable, upstreamSource } from './config.ts';
import { PatchAnchorMissingError } from './errors/patch-anchor-missing.error.ts';
import type { UpstreamFile } from './types/sync.ts';

const adaptersModule = `${upstreamSource.suiteRoot}/http-adapters/src/adapters.ts`;
const nodeAdapterImport = "import { NodeAdapter } from '@nestjs/platform-node';";

// Any construction the plain anchor below would miss, such as generics or extra spaces
const anyNodeAdapterConstruction = /new\s+NodeAdapter\b/;
const nodeAdapterConstruction = 'new NodeAdapter(';

/** The synced copy of one upstream file: a source header, and the patches the harness needs. */
export const transformFile = (file: UpstreamFile, tag: string): string => {
  if (!file.path.endsWith('.ts')) return file.content;

  const header = `// Copied from ${upstreamSource.repository} ${tag}, ${file.path}. MIT License, see LICENSE.\n`;

  const patched =
    file.path === adaptersModule
      ? patchAdaptersModule(file.content)
      : useTargetAdapter(file.content, file.path);

  return header + patched;
};

/** Runs the "node" cases on the target adapter and skips the other adapters. */
export const patchAdaptersModule = (source: string): string => {
  // TargetAdapter falls back to NodeAdapter, so its import must still be there
  const withNodeImport = replaceOnce(source, nodeAdapterImport, nodeAdapterImport, adaptersModule);
  const targetAdapter = `export const TargetAdapter = process.env['${targetAdapterVariable}'] === 'node' ? NodeAdapter : BunAdapter;`;

  const withTarget = replaceOnce(
    withNodeImport,
    'export type AdapterName',
    `${targetAdapter}\n\nexport type AdapterName`,
    adaptersModule,
  );

  const withFactory = replaceOnce(
    withTarget,
    'node: () => new NodeAdapter(),',
    'node: () => new TargetAdapter(),',
    adaptersModule,
  );

  const withFilter = replaceOnce(
    withFactory,
    'return names.map(name => [name]);',
    "return names.filter(name => name === 'node').map(name => [name]);",
    adaptersModule,
  );

  return `import { BunAdapter } from '@nestjs-bun/platform';\n${withFilter}`;
};

/** Makes a file that builds a NodeAdapter itself build the target adapter instead. */
export const useTargetAdapter = (source: string, path: string): string => {
  if (!anyNodeAdapterConstruction.test(source)) return source;

  const adaptersImportPath = findAdaptersImportPath(path);
  const targetImport = `import { TargetAdapter } from '${adaptersImportPath}';\n`;
  const withTargetAdapter = source.split(nodeAdapterConstruction).join('new TargetAdapter(');

  if (anyNodeAdapterConstruction.test(withTargetAdapter)) {
    throw new PatchAnchorMissingError(path, nodeAdapterConstruction);
  }

  return targetImport + withTargetAdapter;
};

const findAdaptersImportPath = (path: string): string => {
  const adaptersModuleFile = adaptersModule.replace(/\.ts$/, '.js');
  const relativePath = posix.relative(posix.dirname(path), adaptersModuleFile);

  return relativePath.startsWith('.') ? relativePath : `./${relativePath}`;
};

// Fails loudly when upstream code moved, instead of silently running the wrong adapter
const replaceOnce = (source: string, anchor: string, replacement: string, path: string): string => {
  const parts = source.split(anchor);

  if (parts.length !== 2) throw new PatchAnchorMissingError(path, anchor);

  return parts.join(replacement);
};
