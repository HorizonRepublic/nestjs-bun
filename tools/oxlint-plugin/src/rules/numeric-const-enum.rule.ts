import { defineRule } from '@oxlint/plugins';
import type { Context, ESTree, Rule } from '@oxlint/plugins';

/**
 * An `as const` object with a type of the same name is an enum-like set; its values must be numbers.
 * Numbers are smaller to store and send, and compare as integers.
 */
export abstract class NumericConstEnumRule {
  private static readonly constTypeName = 'const';

  public static readonly rule: Rule = defineRule({
    meta: {
      type: 'suggestion',
      docs: { description: 'Require numeric values in enum-like `as const` objects.' },
    },
    create: (context: Context) => {
      const objects = new Map<string, ESTree.ObjectExpression>();
      const typeNames = new Set<string>();

      return {
        VariableDeclarator: (node: ESTree.VariableDeclarator): void => {
          const object = NumericConstEnumRule.findConstObject(node);

          if (object && node.id.type === 'Identifier') objects.set(node.id.name, object);
        },
        TSTypeAliasDeclaration: (node: ESTree.TSTypeAliasDeclaration): void => {
          typeNames.add(node.id.name);
        },
        'Program:exit': (): void => {
          for (const [name, object] of objects) {
            if (!typeNames.has(name)) continue;

            for (const property of object.properties) {
              const isNumericProperty =
                property.type === 'Property' &&
                NumericConstEnumRule.isNumericLiteral(property.value);

              if (isNumericProperty) continue;

              context.report({
                node: property,
                message: `Values of "${name}" must be numeric literals.`,
              });
            }
          }
        },
      };
    },
  });

  private static isNumericLiteral(node: ESTree.Node): boolean {
    const isNumber = node.type === 'Literal' && typeof node.value === 'number';

    const isNegativeNumber =
      node.type === 'UnaryExpression' &&
      node.operator === '-' &&
      NumericConstEnumRule.isNumericLiteral(node.argument);

    return isNumber || isNegativeNumber;
  }

  private static findConstObject(node: ESTree.VariableDeclarator): ESTree.ObjectExpression | null {
    const init = node.init;

    const isConstAssertion =
      init?.type === 'TSAsExpression' &&
      init.typeAnnotation.type === 'TSTypeReference' &&
      init.typeAnnotation.typeName.type === 'Identifier' &&
      init.typeAnnotation.typeName.name === NumericConstEnumRule.constTypeName;

    if (!isConstAssertion || init.expression.type !== 'ObjectExpression') return null;

    return init.expression;
  }
}
