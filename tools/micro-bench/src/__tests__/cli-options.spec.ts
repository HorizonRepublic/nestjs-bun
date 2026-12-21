import { CliOptions } from '../cli-options.ts';
import { InvalidOptionValueError } from '../errors/invalid-option-value.error.ts';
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

  it.each(['0', '-5', 'abc'])('rejects the budget %p', (value) => {
    expect(() =>
      CliOptions.readPositiveNumber(['bench', '--budget', value], '--budget', '100'),
    ).toThrow(InvalidOptionValueError);
  });

  it('reads a budget as a number', () => {
    expect(CliOptions.readPositiveNumber(['bench', '--budget', '250'], '--budget', '100')).toBe(
      250,
    );
  });
});
