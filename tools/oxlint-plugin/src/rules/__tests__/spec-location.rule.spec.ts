import { ruleTester as sut } from '../../testing/rule-tester.ts';
import { SpecLocationRule } from '../spec-location.rule.ts';

sut.run('spec-location', SpecLocationRule.rule, {
  valid: [
    { code: 'export {};', filename: 'src/http/__tests__/router.spec.ts' },
    { code: 'export {};', filename: 'src/http/router.ts' },
    { code: 'export {};', filename: 'test/http.spec.ts' },
  ],
  invalid: [{ code: 'export {};', filename: 'src/http/router.spec.ts', errors: 1 }],
});
