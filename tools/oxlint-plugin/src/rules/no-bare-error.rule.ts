import { defineRule } from '@oxlint/plugins';
import type { Context, ESTree, Rule } from '@oxlint/plugins';

/** Thrown errors are specific classes, so callers can handle them by class. */
export abstract class NoBareErrorRule {
  public static readonly rule: Rule = defineRule({
    meta: {
      type: 'suggestion',
      docs: { description: 'Disallow throwing a plain Error.' },
    },
    create: (context: Context) => ({
      ThrowStatement: (node: ESTree.ThrowStatement): void => {
        const argument = node.argument;

        const isPlainError =
          (argument.type === 'NewExpression' || argument.type === 'CallExpression') &&
          argument.callee.type === 'Identifier' &&
          argument.callee.name === 'Error';

        if (!isPlainError) return;

        context.report({
          node: argument,
          message:
            'Throw a specific error class from an errors/<name>.error.ts file instead of Error.',
        });
      },
    }),
  });
}
