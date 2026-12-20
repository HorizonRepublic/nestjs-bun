import { definePlugin } from '@oxlint/plugins';
import type { Plugin } from '@oxlint/plugins';

import { noEnumRule } from './rules/no-enum.rule';
import { noTrackerReferenceRule } from './rules/no-tracker-reference.rule';
import { numericConstEnumRule } from './rules/numeric-const-enum.rule';
import { specLocationRule } from './rules/spec-location.rule';
import { typeNamingRule } from './rules/type-naming.rule';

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
