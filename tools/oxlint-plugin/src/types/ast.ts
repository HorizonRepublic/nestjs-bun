import type { ESTree } from '@oxlint/plugins';

/** A declaration that names a type. */
export type NamedTypeNode = ESTree.TSInterfaceDeclaration | ESTree.TSTypeAliasDeclaration;

/** One parameter of a constructor, a parameter property included. */
export type ConstructorParameter = ESTree.MethodDefinition['value']['params'][number];
