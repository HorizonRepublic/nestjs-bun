import { RuleTester } from 'oxlint/plugins-dev';

import { injectedValueImportRule } from '../injected-value-import.rule.ts';

RuleTester.describe = describe;
RuleTester.it = it;

const sut = new RuleTester({ languageOptions: { parserOptions: { lang: 'ts' } } });

sut.run('injected-value-import', injectedValueImportRule, {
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
