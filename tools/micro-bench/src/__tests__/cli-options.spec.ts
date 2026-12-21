import { CliOptions } from '../cli-options.ts';
import { MissingOptionValueError } from '../errors/missing-option-value.error.ts';

describe('CliOptions.read', () => {
  it.each<[string[], string | undefined]>([
    [['bench', '--filter', 'router'], 'router'],
    [['bench'], undefined],
  ])('reads %p', (argv, expected) => {
    expect(CliOptions.read(argv, '--filter', 'router')).toBe(expected);
  });

  it.each([[['bench', '--filter']], [['bench', '--filter', '--json', 'a.json']]])(
    'rejects a flag without its value in %p',
    (argv) => {
      expect(() => CliOptions.read(argv, '--filter', 'router')).toThrow(MissingOptionValueError);
    },
  );
});
