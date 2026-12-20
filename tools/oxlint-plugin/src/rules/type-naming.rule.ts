import { defineRule } from '@oxlint/plugins';
import type { Context, Rule } from '@oxlint/plugins';

import type { NamedTypeNode } from '../types/ast.ts';
import type { TypeNamingOptions } from '../types/rule-options.ts';

/** Type names are PascalCase and never carry the `I` prefix. */
export abstract class TypeNamingRule {
  private static readonly pascalCase = /^[A-Z][A-Za-z0-9]*$/;
  private static readonly interfacePrefix = /^I[A-Z][a-z]/;

  public static readonly rule: Rule = defineRule({
    meta: {
      type: 'suggestion',
      docs: { description: 'Require PascalCase type names without an `I` prefix.' },
      schema: [
        {
          type: 'object',
          properties: { allow: { type: 'array', items: { type: 'string' } } },
          additionalProperties: false,
        },
      ],
    },
    create: (context: Context) => {
      const allowed = new Set(TypeNamingRule.readAllowList(context.options[0]));

      const check = (node: NamedTypeNode): void => {
        const name = node.id.name;
        const isAllowed = allowed.has(name);

        if (isAllowed) return;

        if (!TypeNamingRule.pascalCase.test(name)) {
          context.report({ node: node.id, message: `Type name "${name}" must be PascalCase.` });

          return;
        }

        if (TypeNamingRule.interfacePrefix.test(name)) {
          context.report({
            node: node.id,
            message: `Type name "${name}" must not use the "I" prefix; name it by its role.`,
          });
        }
      };

      return { TSInterfaceDeclaration: check, TSTypeAliasDeclaration: check };
    },
  });

  private static isTypeNamingOptions(value: unknown): value is TypeNamingOptions {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
  }

  private static readAllowList(value: unknown): string[] {
    const allow = TypeNamingRule.isTypeNamingOptions(value) ? value.allow : undefined;

    return Array.isArray(allow) ? allow.filter((name) => typeof name === 'string') : [];
  }
}
