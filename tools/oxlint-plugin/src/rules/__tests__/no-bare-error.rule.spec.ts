import { ruleTester as sut } from '../../testing/rule-tester.ts';
import { noBareErrorRule } from '../no-bare-error.rule.ts';

sut.run('no-bare-error', noBareErrorRule, {
  valid: ['throw new RouteConflictError();', 'const error = new Error("x");'],
  invalid: [{ code: "throw new Error('failed');", errors: 1 }],
});
