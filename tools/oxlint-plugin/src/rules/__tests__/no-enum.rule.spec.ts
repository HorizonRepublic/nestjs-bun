import { RuleTester } from 'oxlint/plugins-dev';

import { noEnumRule } from '../no-enum.rule.ts';

RuleTester.describe = describe;
RuleTester.it = it;

const sut = new RuleTester({ languageOptions: { parserOptions: { lang: 'ts' } } });

sut.run('no-enum', noEnumRule, {
  valid: ['const Kind = { A: 0 } as const;'],
  invalid: [{ code: 'enum Kind { A, B }', errors: 1 }],
});
