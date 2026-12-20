import { defineRule } from '@oxlint/plugins';
import type { Context, ESTree, Rule } from '@oxlint/plugins';

const errorFile = /[\\/]errors[\\/][^\\/]+\.error\.ts$/;

/** Each error class lives alone in errors/<name>.error.ts. */
export const errorPlacementRule: Rule = defineRule({
  meta: {
    type: 'suggestion',
    docs: { description: 'Require error classes to live in errors/<name>.error.ts.' },
  },
  create: (context: Context) => {
    let errorClasses = 0;

    return {
      ClassDeclaration: (node: ESTree.Class): void => {
        const superClass = node.superClass;
        const extendsError = superClass?.type === 'Identifier' && superClass.name.endsWith('Error');

        if (!extendsError) return;

        errorClasses += 1;

        const isMisplaced = !errorFile.test(context.filename);
        const isSecondInFile = errorClasses > 1;

        if (isMisplaced) {
          context.report({ node, message: 'Move this error class into errors/<name>.error.ts.' });
        } else if (isSecondInFile) {
          context.report({ node, message: 'Keep one error class per file.' });
        }
      },
    };
  },
});
