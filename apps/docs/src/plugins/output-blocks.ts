import { defineMdastPlugin } from 'satteri';
import type { MdastPluginDefinition } from 'satteri';

const shown: ReadonlySet<string> = new Set(['text', 'http', 'json']);

/** What a reader gets, not writes, has no frame: a block without a file name in these languages. */
export const outputBlocks = (): MdastPluginDefinition =>
  defineMdastPlugin({
    name: 'output-blocks',
    code: (node, context): void => {
      const meta = node.meta ?? '';

      if (!shown.has(node.lang ?? '') || meta.includes('title=')) return;

      context.setProperty(node, 'meta', `${meta} frame="none"`);
    },
  });
