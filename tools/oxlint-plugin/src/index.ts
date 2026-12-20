import { definePlugin } from '@oxlint/plugins';
import type { Plugin } from '@oxlint/plugins';

import { ErrorPlacementRule } from './rules/error-placement.rule.ts';
import { InjectedValueImportRule } from './rules/injected-value-import.rule.ts';
import { NoBareErrorRule } from './rules/no-bare-error.rule.ts';
import { NoEnumRule } from './rules/no-enum.rule.ts';
import { NoTrackerReferenceRule } from './rules/no-tracker-reference.rule.ts';
import { NumericConstEnumRule } from './rules/numeric-const-enum.rule.ts';
import { SpecLocationRule } from './rules/spec-location.rule.ts';
import { TypeNamingRule } from './rules/type-naming.rule.ts';

/** Lint rules for conventions that oxlint does not cover. Registered as `local` in `.oxlintrc.json`. */
const plugin: Plugin = definePlugin({
  meta: { name: 'local' },
  rules: {
    'error-placement': ErrorPlacementRule.rule,
    'injected-value-import': InjectedValueImportRule.rule,
    'no-bare-error': NoBareErrorRule.rule,
    'no-enum': NoEnumRule.rule,
    'no-tracker-reference': NoTrackerReferenceRule.rule,
    'numeric-const-enum': NumericConstEnumRule.rule,
    'spec-location': SpecLocationRule.rule,
    'type-naming': TypeNamingRule.rule,
  },
});

export default plugin;
