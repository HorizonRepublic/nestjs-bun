import type { Element, ElementContent } from 'hast';
import { defineHastPlugin } from 'satteri';
import type { HastPluginDefinition } from 'satteri';

const head = 'Error';
const longest = 60;

const listElements = (nodes: readonly ElementContent[], name: string): Element[] =>
  nodes.filter((node): node is Element => node.type === 'element' && node.tagName === name);

const buildId = (text: string): string =>
  text
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/g, '-')
    .slice(0, longest)
    .replaceAll(/^-|-$/g, '');

/** Gives each row of a table of errors an address, so that an answer can point to it. */
export const errorAnchors = (): HastPluginDefinition =>
  defineHastPlugin({
    name: 'error-anchors',
    element: {
      filter: ['table'],
      visit: (node, context): void => {
        const [title] = listElements(node.children, 'thead')
          .flatMap(({ children }) => listElements(children, 'tr'))
          .flatMap(({ children }) => listElements(children, 'th'));

        if (title === undefined || context.textContent(title) !== head) return;

        const rows = listElements(node.children, 'tbody').flatMap(({ children }) =>
          listElements(children, 'tr'),
        );

        for (const row of rows) {
          const [cell] = listElements(row.children, 'td');

          if (cell !== undefined) {
            context.setProperty(row, 'id', buildId(context.textContent(cell)));
          }
        }
      },
    },
  });
