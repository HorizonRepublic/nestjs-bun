import { ruleTester as sut } from '../../testing/rule-tester.ts';
import { NumericConstEnumRule } from '../numeric-const-enum.rule.ts';

sut.run('numeric-const-enum', NumericConstEnumRule.rule, {
  valid: [
    'const Kind = { A: 0, B: 1, C: -1 } as const; type Kind = (typeof Kind)[keyof typeof Kind];',
    "const labels = { a: 'x' } as const;",
  ],
  invalid: [
    {
      code: "const Kind = { A: 'a', B: 1 } as const; type Kind = (typeof Kind)[keyof typeof Kind];",
      errors: 1,
    },
  ],
});
