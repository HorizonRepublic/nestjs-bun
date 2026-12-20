import { ruleTester as sut } from '../../testing/rule-tester.ts';
import { InjectedValueImportRule } from '../injected-value-import.rule.ts';

sut.run('injected-value-import', InjectedValueImportRule.rule, {
  valid: [
    "import { Dep } from './dep'; @Injectable() class Some { constructor(private readonly dep: Dep) {} }",
    "import type { Options } from './options'; class Plain { constructor(options: Options) {} }",
    "import type { Options } from './options'; @Injectable() class Some { run(options: Options): void {} }",
  ],
  invalid: [
    {
      code: "import type { Dep } from './dep'; @Injectable() class Some { constructor(private readonly dep: Dep) {} }",
      errors: 1,
    },
    {
      code: "import { type Dep } from './dep'; @Injectable() class Some { constructor(dep: Dep) {} }",
      errors: 1,
    },
  ],
});
