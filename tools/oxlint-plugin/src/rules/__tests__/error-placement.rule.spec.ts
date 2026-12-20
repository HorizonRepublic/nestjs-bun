import { ruleTester as sut } from '../../testing/rule-tester.ts';
import { ErrorPlacementRule } from '../error-placement.rule.ts';

sut.run('error-placement', ErrorPlacementRule.rule, {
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
