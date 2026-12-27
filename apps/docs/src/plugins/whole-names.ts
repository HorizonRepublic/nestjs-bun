import { defineHastPlugin } from 'satteri';
import type { HastPluginDefinition } from 'satteri';

const longest = 32;

/** Keeps a name such as `X-Forwarded-For` on one line; code with spaces may break at them. */
export const wholeNames = (): HastPluginDefinition =>
  defineHastPlugin({
    name: 'whole-names',
    element: {
      filter: ['code'],
      visit: (node, context): void => {
        const text = context.textContent(node);

        if (text.length <= longest && !/\s/.test(text)) {
          context.setProperty(node, 'className', ['whole']);
        }
      },
    },
  });
