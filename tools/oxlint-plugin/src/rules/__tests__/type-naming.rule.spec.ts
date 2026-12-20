import { RuleTester } from 'oxlint/plugins-dev';

import { typeNamingRule } from '../type-naming.rule.ts';

RuleTester.describe = describe;
RuleTester.it = it;

const sut = new RuleTester({ languageOptions: { parserOptions: { lang: 'ts' } } });

sut.run('type-naming', typeNamingRule, {
  valid: [
    'interface SomeOptions {}',
    'type SomeKind = number;',
    { code: 'interface IPv4Address {}', options: [{ allow: ['IPv4Address'] }] },
    'interface Item {}',
  ],
  invalid: [
    { code: 'interface ISomeService {}', errors: 1 },
    { code: 'type IOptions = {};', errors: 1 },
    { code: 'interface some_options {}', errors: 1 },
  ],
});
