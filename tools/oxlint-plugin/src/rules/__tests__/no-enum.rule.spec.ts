import { ruleTester as sut } from '../../testing/rule-tester.ts';
import { NoEnumRule } from '../no-enum.rule.ts';

sut.run('no-enum', NoEnumRule.rule, {
  valid: ['const Kind = { A: 0 } as const;'],
  invalid: [{ code: 'enum Kind { A, B }', errors: 1 }],
});
