import { RuleTester } from 'oxlint/plugins-dev';

import { errorPlacementRule } from '../error-placement.rule.ts';

RuleTester.describe = describe;
RuleTester.it = it;

const sut = new RuleTester({ languageOptions: { parserOptions: { lang: 'ts' } } });

sut.run('error-placement', errorPlacementRule, {
  valid: [
    {
      code: 'export class RouteConflictError extends Error {}',
      filename: 'src/http/errors/route-conflict.error.ts',
    },
    { code: 'export class Router extends Base {}', filename: 'src/http/router.ts' },
  ],
  invalid: [
    {
      code: 'export class RouteConflictError extends Error {}',
      filename: 'src/http/router.ts',
      errors: 1,
    },
    {
      code: 'export class AError extends Error {} export class BError extends AError {}',
      filename: 'src/http/errors/a.error.ts',
      errors: 1,
    },
  ],
});
