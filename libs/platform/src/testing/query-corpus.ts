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

    return ['', '&', '=', '==', 'a=1&a=2&a=3', ...pairs, ...twoPairs];
  }
}
