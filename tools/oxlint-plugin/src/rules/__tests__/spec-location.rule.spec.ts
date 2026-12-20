import { RuleTester } from 'oxlint/plugins-dev';

import { specLocationRule } from '../spec-location.rule.ts';

RuleTester.describe = describe;
RuleTester.it = it;

const sut = new RuleTester({ languageOptions: { parserOptions: { lang: 'ts' } } });

sut.run('spec-location', specLocationRule, {
  valid: [
    { code: 'export {};', filename: 'src/http/__tests__/router.spec.ts' },
    { code: 'export {};', filename: 'src/http/router.ts' },
    { code: 'export {};', filename: 'test/http.spec.ts' },
  ],
  invalid: [{ code: 'export {};', filename: 'src/http/router.spec.ts', errors: 1 }],
});
