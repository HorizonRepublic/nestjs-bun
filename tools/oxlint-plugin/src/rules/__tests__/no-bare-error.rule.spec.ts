import { RuleTester } from 'oxlint/plugins-dev';

import { noBareErrorRule } from '../no-bare-error.rule.ts';

RuleTester.describe = describe;
RuleTester.it = it;

const sut = new RuleTester({ languageOptions: { parserOptions: { lang: 'ts' } } });

sut.run('no-bare-error', noBareErrorRule, {
  valid: ['throw new RouteConflictError();', 'const error = new Error("x");'],
  invalid: [{ code: "throw new Error('failed');", errors: 1 }],
});
