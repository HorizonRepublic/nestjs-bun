import { posix } from 'node:path';

import { PatchAnchorMissingError } from './errors/patch-anchor-missing.error.ts';
import type { UpstreamFile } from './types/sync.ts';

const adaptersModule = 'integration/http-adapters/src/adapters.ts';
const nodeAdapterConstruction = 'new NodeAdapter(';

/** The synced copy of one upstream file: a source header, and the patches the harness needs. */
export const transformFile = (file: UpstreamFile, tag: string): string => {
  if (!file.path.endsWith('.ts')) return file.content;

  const header = `// Copied from nestjs/nest ${tag}, ${file.path}. MIT License, see LICENSE.\n`;

  const patched =
    file.path === adaptersModule
      ? patchAdaptersModule(file.content)
      : useTargetAdapter(file.content, file.path);

  return header + patched;
};

/**
 * Runs every "node" case on the adapter that NEST_CONFORMANCE_ADAPTER names (BunAdapter unless
 * it is "node"), so tables keyed by "node" in the specs keep applying; other adapters are skipped.
 */
export const patchAdaptersModule = (source: string): string => {
  const withTarget = replaceOnce(
    source,
    'export type AdapterName',
    [
      "export const TargetAdapter = process.env['NEST_CONFORMANCE_ADAPTER'] === 'node' ? NodeAdapter : BunAdapter;",
      '',
      'export type AdapterName',
    ].join('\n'),
  );

  const withFactory = replaceOnce(
    withTarget,
    'node: () => new NodeAdapter(),',
    'node: () => new TargetAdapter(),',
  );

  const withFilter = replaceOnce(
    withFactory,
    'return names.map(name => [name]);',
    "return names.filter(name => name === 'node').map(name => [name]);",
  );

  return `import { BunAdapter } from '@nestjs-bun/platform';\n${withFilter}`;
};

/** Makes a file that builds a NodeAdapter itself build the target adapter instead. */
export const useTargetAdapter = (source: string, path: string): string => {
  if (!source.includes(nodeAdapterConstruction)) return source;

  const adaptersImportPath = findAdaptersImportPath(path);
  const targetImport = `import { TargetAdapter } from '${adaptersImportPath}';\n`;
  const withTargetAdapter = source.split(nodeAdapterConstruction).join('new TargetAdapter(');

  return targetImport + withTargetAdapter;
};

const findAdaptersImportPath = (path: string): string => {
  const adaptersModuleFile = adaptersModule.replace(/\.ts$/, '.js');
  const relativePath = posix.relative(posix.dirname(path), adaptersModuleFile);

  return relativePath.startsWith('.') ? relativePath : `./${relativePath}`;
};

// Fails loudly when upstream code moved, instead of silently running the wrong adapter
const replaceOnce = (
  source: string,
  anchor: string,
  replacement: string,
  path: string = adaptersModule,
): string => {
  const parts = source.split(anchor);

  if (parts.length !== 2) throw new PatchAnchorMissingError(path, anchor);

  return parts.join(replacement);
};
