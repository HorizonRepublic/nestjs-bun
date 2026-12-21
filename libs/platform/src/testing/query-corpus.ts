/** Generated query strings for testing QueryString against fast-querystring. */
export abstract class QueryCorpus {
  // Plus signs, broken and multi-byte escapes, and encoded "=" and "&"
  private static readonly keys = [
    'a',
    'a+b',
    'caf%C3%A9',
    '%2B+x',
    'a%3Db',
    '__proto__',
    'constructor',
    '',
    'x%ZZ',
  ];

  private static readonly values = [
    '1',
    '',
    'John+Doe',
    'a=b',
    '%F0%9F%98%80',
    '%ed%a0%80',
    '%C0%80',
    '%C3%28',
    '%',
    '%4',
    '%26%3D',
    '%E0%A4%A+x',
    '\uD800',
  ];

  private static readonly separators = ['&', '&&'];

  /** Every query of one or two pairs, each pair with or without "=", and a key repeated three times. */
  public static build(): string[] {
    const pairs = QueryCorpus.keys.flatMap((key) => [
      key,
      ...QueryCorpus.values.map((value) => `${key}=${value}`),
    ]);

    const twoPairs = pairs.flatMap((first) =>
      QueryCorpus.separators.flatMap((separator) =>
        pairs.map((second) => first + separator + second),
      ),
    );

    return [
      '',
      '&',
      '=',
      '==',
      'a=1&a=2&a=3',
      ...pairs,
      ...twoPairs,
      ...QueryCorpus.buildLong(pairs),
    ];
  }

  // Inputs past 128 characters take the indexOf path when the first pair is longer than 16
  private static buildLong(pairs: string[]): string[] {
    const filler = pairs.slice(0, 24).join('&');
    const longKey = 'tracking_parameter_name';
    const noSeparator = filler.replaceAll('&', '%26');

    const perPair = pairs.flatMap((pair) => [
      `${longKey}=${pair}&${filler}`,
      `${pair}&${filler}&${longKey}=${pair}`,
      `${longKey}=1&&${pair}&${filler}&`,
      `${longKey}=${pair}${noSeparator}`,
    ]);

    return [...perPair, ...QueryCorpus.buildThresholds()];
  }

  // Lengths around 128 with a first pair around 16 characters, on both sides of each threshold
  private static buildThresholds(): string[] {
    return [15, 16, 17].flatMap((firstPair) =>
      [126, 127, 128, 129].map((length) => {
        const first = `${'k'.repeat(firstPair - 2)}=1`;
        const rest = `&b=${'v+%41'.repeat(length)}`;

        return (first + rest).slice(0, length);
      }),
    );
  }
}
