import { readFileSync } from 'node:fs';

import { defineMdastPlugin } from 'satteri';
import type { MdastPluginDefinition } from 'satteri';

import { MissingRegionError } from '../errors/missing-region.error.ts';

const EXAMPLES = new URL('../../examples/', import.meta.url);
const FILE = /\bfile="([^"]+)"/;
const REGION = /\bregion="([^"]+)"/;

const cut = (text: string, name: string, file: string): string => {
  const lines = text.split('\n');
  const from = lines.findIndex((line) => line.trim() === `// #region ${name}`);
  const to = lines.findIndex((line, at) => at > from && line.trim() === '// #endregion');

  if (from === -1 || to === -1) throw new MissingRegionError(file, name);

  const body = lines.slice(from + 1, to);

  const indent = Math.min(
    ...body.filter((line) => line.trim() !== '').map((line) => line.search(/\S/)),
  );

  return body.map((line) => line.slice(indent)).join('\n');
};

// Readers have their files in one folder, and write imports as Nest does
const showImports = (code: string): string =>
  code.replaceAll(/(from |import )'\.\.?\/(?:[^']*\/)?([^'/]+)\.ts'/g, "$1'./$2.js'");

/** Fills a block with code that the type checker reads: ```ts file="main.ts" region="boot" {2}. */
export const codeFromFile = (): MdastPluginDefinition =>
  defineMdastPlugin({
    name: 'code-from-file',
    code: (node, ctx): void => {
      const meta = node.meta ?? '';
      const file = FILE.exec(meta)?.[1];

      if (file === undefined) return;

      const text = readFileSync(new URL(file, EXAMPLES), 'utf8').trimEnd();
      const region = REGION.exec(meta)?.[1];

      const code = region === undefined ? text : cut(text, region, file);

      ctx.setProperty(node, 'value', showImports(code));

      if (!meta.includes('title=')) {
        ctx.setProperty(node, 'meta', `${meta} title="${file.split('/').at(-1)}"`);
      }
    },
  });
