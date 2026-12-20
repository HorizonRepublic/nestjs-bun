import { ruleTester as sut } from '../../testing/rule-tester.ts';
import { noEnumRule } from '../no-enum.rule.ts';

sut.run('no-enum', noEnumRule, {
  valid: ['const Kind = { A: 0 } as const;'],
  invalid: [{ code: 'enum Kind { A, B }', errors: 1 }],
});
