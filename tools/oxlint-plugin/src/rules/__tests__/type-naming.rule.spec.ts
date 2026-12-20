import { ruleTester as sut } from '../../testing/rule-tester.ts';
import { TypeNamingRule } from '../type-naming.rule.ts';

sut.run('type-naming', TypeNamingRule.rule, {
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
