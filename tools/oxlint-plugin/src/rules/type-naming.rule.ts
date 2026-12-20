import { defineRule } from '@oxlint/plugins';
import type { Context, ESTree, Rule } from '@oxlint/plugins';

import type { TypeNamingOptions } from '../types/rule-options.ts';

type NamedTypeNode = ESTree.TSInterfaceDeclaration | ESTree.TSTypeAliasDeclaration;

const pascalCase = /^[A-Z][A-Za-z0-9]*$/;
const interfacePrefix = /^I[A-Z][a-z]/;

const isTypeNamingOptions = (value: unknown): value is TypeNamingOptions =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const readAllowList = (value: unknown): string[] => {
  const allow = isTypeNamingOptions(value) ? value.allow : undefined;

  return Array.isArray(allow) ? allow.filter((name) => typeof name === 'string') : [];
};

/** Type names are PascalCase and never carry the `I` prefix. */
export const typeNamingRule: Rule = defineRule({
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
    const allowed = new Set(readAllowList(context.options[0]));

    const check = (node: NamedTypeNode): void => {
      const name = node.id.name;
      const isAllowed = allowed.has(name);

      if (isAllowed) return;

      if (!pascalCase.test(name)) {
        context.report({ node: node.id, message: `Type name "${name}" must be PascalCase.` });

        return;
      }

      if (interfacePrefix.test(name)) {
        context.report({
          node: node.id,
          message: `Type name "${name}" must not use the "I" prefix; name it by its role.`,
        });
      }
    };

    return { TSInterfaceDeclaration: check, TSTypeAliasDeclaration: check };
  },
});
