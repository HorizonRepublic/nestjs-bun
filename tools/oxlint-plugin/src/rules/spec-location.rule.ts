import { defineRule } from '@oxlint/plugins';
import type { Context, ESTree, Rule } from '@oxlint/plugins';

const specFile = /\.spec\.[cm]?tsx?$/;
const testsFolder = /[\\/]__tests__[\\/][^\\/]+$/;

// Integration tests live in the project's test/ folder.
const integrationFolder = /(^|[\\/])test[\\/]/;

/** Spec files live in the `__tests__` folder of the module they test. */
export const specLocationRule: Rule = defineRule({
  meta: {
    type: 'suggestion',
    docs: { description: 'Require spec files to be inside a __tests__ folder.' },
  },
  create: (context: Context) => ({
    Program: (node: ESTree.Program): void => {
      const isMisplacedSpec =
        specFile.test(context.filename) &&
        !testsFolder.test(context.filename) &&
        !integrationFolder.test(context.filename);

      if (!isMisplacedSpec) return;

      context.report({
        node,
        message: 'Move this spec file into the __tests__ folder of the module it tests.',
      });
    },
  }),
});
