import { ruleTester as sut } from '../../testing/rule-tester.ts';
import { NoTrackerReferenceRule } from '../no-tracker-reference.rule.ts';

sut.run('no-tracker-reference', NoTrackerReferenceRule.rule, {
  valid: [
    '// Keeps the socket open until the peer acknowledges the close frame.',
    '// UTF-8 input only.',
    '// Dates are ISO-8601, hashes SHA-256.',
    '// Remove with the fix of https://github.com/other/project/issues/42',
  ],
  invalid: [
    { code: '// Workaround for ABC-123', errors: 1 },
    { code: '// See #42', errors: 1 },
    { code: '// Fixed before (#42)', errors: 1 },
    { code: '/* https://github.com/org/repo/pull/7 */', errors: 1 },
    { code: '// See https://github.com/HorizonRepublic/nestjs-bun/issues/7', errors: 1 },
    { code: '// https://github.com/other/project/issues/42 and #43', errors: 1 },
  ],
});
