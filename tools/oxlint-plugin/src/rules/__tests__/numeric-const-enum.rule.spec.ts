import { RuleTester } from 'oxlint/plugins-dev';

import { numericConstEnumRule } from '../numeric-const-enum.rule.ts';

RuleTester.describe = describe;
RuleTester.it = it;

const sut = new RuleTester({ languageOptions: { parserOptions: { lang: 'ts' } } });

sut.run('numeric-const-enum', numericConstEnumRule, {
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
