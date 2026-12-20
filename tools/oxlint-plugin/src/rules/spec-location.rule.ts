import { defineRule } from '@oxlint/plugins';
import type { Context, ESTree, Rule } from '@oxlint/plugins';

/** Spec files live in the `__tests__` folder of the module they test. */
export abstract class SpecLocationRule {
  private static readonly specFile = /\.spec\.[cm]?tsx?$/;
  private static readonly testsFolder = /[\\/]__tests__[\\/][^\\/]+$/;

  // Integration tests live in the project's test/ folder
  private static readonly integrationFolder = /(^|[\\/])test[\\/]/;

  public static readonly rule: Rule = defineRule({
    meta: {
      type: 'suggestion',
      docs: { description: 'Require spec files to be inside a __tests__ folder.' },
    },
    create: (context: Context) => ({
      Program: (node: ESTree.Program): void => {
        const isMisplacedSpec =
          SpecLocationRule.specFile.test(context.filename) &&
          !SpecLocationRule.testsFolder.test(context.filename) &&
          !SpecLocationRule.integrationFolder.test(context.filename);

        if (!isMisplacedSpec) return;

        context.report({
          node,
          message: 'Move this spec file into the __tests__ folder of the module it tests.',
        });
      },
    }),
  });
}
