import { defineRule } from '@oxlint/plugins';
import type { Context, ESTree, Rule } from '@oxlint/plugins';

/** Finite sets are `as const` objects, never TypeScript enums. */
export abstract class NoEnumRule {
  public static readonly rule: Rule = defineRule({
    meta: {
      type: 'suggestion',
      docs: { description: 'Disallow TypeScript enums in favour of numeric `as const` objects.' },
    },
    create: (context: Context) => ({
      TSEnumDeclaration: (node: ESTree.TSEnumDeclaration): void => {
        context.report({
          node: node.id,
          message:
            'Use an `as const` object with numeric values and a type of the same name instead of an enum.',
        });
      },
    }),
  });
}
