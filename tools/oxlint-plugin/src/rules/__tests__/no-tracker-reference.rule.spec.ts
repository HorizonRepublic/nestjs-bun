import { RuleTester } from 'oxlint/plugins-dev';

import { noTrackerReferenceRule } from '../no-tracker-reference.rule.ts';

RuleTester.describe = describe;
RuleTester.it = it;

const sut = new RuleTester({ languageOptions: { parserOptions: { lang: 'ts' } } });

sut.run('no-tracker-reference', noTrackerReferenceRule, {
  valid: [
    '// Keeps the socket open until the peer acknowledges the close frame.',
    '// UTF-8 input only.',
    '// Dates are ISO-8601, hashes SHA-256.',
  ],
  invalid: [
    { code: '// Workaround for ABC-123', errors: 1 },
    { code: '// See #42', errors: 1 },
    { code: '/* https://github.com/org/repo/pull/7 */', errors: 1 },
  ],
});
