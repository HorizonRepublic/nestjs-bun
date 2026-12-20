import { definePlugin } from '@oxlint/plugins';
import type { Plugin } from '@oxlint/plugins';

import { errorPlacementRule } from './rules/error-placement.rule.ts';
import { injectedValueImportRule } from './rules/injected-value-import.rule.ts';
import { noBareErrorRule } from './rules/no-bare-error.rule.ts';
import { noEnumRule } from './rules/no-enum.rule.ts';
import { noTrackerReferenceRule } from './rules/no-tracker-reference.rule.ts';
import { numericConstEnumRule } from './rules/numeric-const-enum.rule.ts';
import { specLocationRule } from './rules/spec-location.rule.ts';
import { typeNamingRule } from './rules/type-naming.rule.ts';

/** Lint rules for conventions that oxlint does not cover. Registered as `local` in `.oxlintrc.json`. */
const plugin: Plugin = definePlugin({
  meta: { name: 'local' },
  rules: {
    'error-placement': errorPlacementRule,
    'injected-value-import': injectedValueImportRule,
    'no-bare-error': noBareErrorRule,
    'no-enum': noEnumRule,
    'no-tracker-reference': noTrackerReferenceRule,
    'numeric-const-enum': numericConstEnumRule,
    'spec-location': specLocationRule,
    'type-naming': typeNamingRule,
  },
});

export default plugin;
