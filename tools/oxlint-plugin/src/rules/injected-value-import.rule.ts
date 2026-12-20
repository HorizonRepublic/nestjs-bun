import { defineRule } from '@oxlint/plugins';
import type { Context, ESTree, Rule } from '@oxlint/plugins';

import type { ConstructorParameter } from '../types/ast.ts';

/**
 * Constructor parameters of a decorated class are resolved by Nest from `design:paramtypes`.
 * A type-only import erases the class, so the metadata loses it and injection fails at runtime.
 */
export abstract class InjectedValueImportRule {
  public static readonly rule: Rule = defineRule({
    meta: {
      type: 'problem',
      docs: {
        description: 'Disallow type-only imports of classes injected through a constructor.',
      },
    },
    create: (context: Context) => {
      const typeOnly = new Set<string>();

      return {
        ImportDeclaration: (node: ESTree.ImportDeclaration): void => {
          for (const specifier of node.specifiers) {
            const isTypeOnly =
              node.importKind === 'type' ||
              ('importKind' in specifier && specifier.importKind === 'type');

            if (isTypeOnly) typeOnly.add(specifier.local.name);
          }
        },
        MethodDefinition: (node: ESTree.MethodDefinition): void => {
          const owner = node.parent.parent;

          const isDecoratedClass =
            owner !== null && 'decorators' in owner && owner.decorators.length > 0;

          if (node.kind !== 'constructor' || !isDecoratedClass) return;

          for (const parameter of node.value.params) {
            const name = InjectedValueImportRule.readTypeName(parameter);

            if (name === null || !typeOnly.has(name)) continue;

            context.report({
              node: parameter,
              message: `Import "${name}" as a value: Nest reads constructor types from metadata, and a type-only import erases them.`,
            });
          }
        },
      };
    },
  });

  private static readTypeName(parameter: ConstructorParameter): string | null {
    const target = parameter.type === 'TSParameterProperty' ? parameter.parameter : parameter;

    const annotation =
      'typeAnnotation' in target ? target.typeAnnotation?.typeAnnotation : undefined;

    if (annotation?.type !== 'TSTypeReference') return null;

    const typeName = annotation.typeName;

    return typeName.type === 'Identifier' ? typeName.name : null;
  }
}
