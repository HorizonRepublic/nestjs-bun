import { defineHastPlugin } from 'satteri';
import type { HastPluginDefinition } from 'satteri';

/** A wide table scrolls by itself, and the page does not. */
export const tableFrame = (): HastPluginDefinition =>
  defineHastPlugin({
    name: 'table-frame',
    element: {
      filter: ['table'],
      visit: (node, context): void => {
        context.wrapNode(node, {
          type: 'element',
          tagName: 'div',
          properties: { className: ['table'], tabIndex: 0 },
          children: [],
        });
      },
    },
  });
