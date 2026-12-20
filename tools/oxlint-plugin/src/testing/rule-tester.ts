import { RuleTester } from 'oxlint/plugins-dev';

// Bun disables `it.only` in CI and throws when it is read, so the tester gets a wrapper without it.
RuleTester.describe = describe;

RuleTester.it = (text: string, fn: () => void): void => {
  it(text, fn);
};

/** Rule tester for TypeScript sources, wired to the global test API of `bun test`. */
export const ruleTester: RuleTester = new RuleTester({
  languageOptions: { parserOptions: { lang: 'ts' } },
});
