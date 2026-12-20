import { definePlugin } from '@oxlint/plugins';
import type { Plugin } from '@oxlint/plugins';

import { noEnumRule } from './rules/no-enum.rule.ts';
import { noTrackerReferenceRule } from './rules/no-tracker-reference.rule.ts';
import { numericConstEnumRule } from './rules/numeric-const-enum.rule.ts';
import { specLocationRule } from './rules/spec-location.rule.ts';
import { typeNamingRule } from './rules/type-naming.rule.ts';

/** Lint rules for conventions that oxlint does not cover. Registered as `local` in `.oxlintrc.json`. */
const plugin: Plugin = definePlugin({
  meta: { name: 'local' },
  rules: {
    'no-enum': noEnumRule,
    'no-tracker-reference': noTrackerReferenceRule,
    'numeric-const-enum': numericConstEnumRule,
    'spec-location': specLocationRule,
    'type-naming': typeNamingRule,
  },
});

export default plugin;
