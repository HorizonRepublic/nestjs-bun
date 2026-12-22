import { ruleTester as sut } from '../../testing/rule-tester.ts';
import { NoBareErrorRule } from '../no-bare-error.rule.ts';

sut.run('no-bare-error', NoBareErrorRule.rule, {
  valid: ['throw new RouteConflictError();', 'const error = new Error("x");'],
  invalid: [
    { code: "throw new Error('failed');", errors: 1 },
    { code: "throw Error('failed');", errors: 1 },
  ],
});
