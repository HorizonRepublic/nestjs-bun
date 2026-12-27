interface CodeColors {
  readonly name: string;
  readonly type: 'light' | 'dark';
  readonly ink: string;
  readonly page: string;
  readonly quiet: string;
  readonly keyword: string;
  readonly text: string;
  readonly typeName: string;
}

interface TokenRule {
  scope: string[];
  settings: { foreground?: string; fontStyle?: string };
}

interface Theme {
  name: string;
  type: 'light' | 'dark';
  colors: Record<string, string>;
  tokenColors: TokenRule[];
}

/** Few colors on purpose: comments, strings, keywords and names of types. The rest is ink. */
export abstract class CodeTheme {
  public static readonly light: Theme = CodeTheme.build({
    name: 'fit-light',
    type: 'light',
    ink: '#1c1b20',
    page: '#f6f1f8',
    quiet: '#605c6b',
    keyword: '#5139a7',
    text: '#005774',
    typeName: '#285e4f',
  });

  public static readonly dark: Theme = CodeTheme.build({
    name: 'fit-dark',
    type: 'dark',
    ink: '#e9e4ea',
    page: '#1e1d22',
    quiet: '#aea9b8',
    keyword: '#d6cbfe',
    text: '#b4e4f5',
    typeName: '#a5ddca',
  });

  private static color(foreground: string, ...scope: string[]): TokenRule {
    return { scope, settings: { foreground } };
  }

  private static build({
    name,
    type,
    ink,
    page,
    quiet,
    keyword,
    text,
    typeName,
  }: CodeColors): Theme {
    return {
      name,
      type,
      colors: { 'editor.background': page, 'editor.foreground': ink },
      tokenColors: [
        CodeTheme.color(quiet, 'comment', 'punctuation.definition.comment'),
        CodeTheme.color(
          ink,
          'string.unquoted.argument.shell',
          'constant.other.option',
          'string.unquoted.argument.shell constant.other.option',
        ),
        CodeTheme.color(keyword, 'entity.name.command.shell', 'entity.name.function.call.shell'),
        CodeTheme.color(
          text,
          'string',
          'punctuation.definition.string',
          'constant.numeric',
          'constant.language',
        ),
        CodeTheme.color(
          ink,
          'meta.template.expression',
          'keyword.operator',
          'punctuation',
          'variable',
        ),
        CodeTheme.color(
          keyword,
          'keyword',
          'storage',
          'punctuation.decorator',
          'meta.decorator entity.name.function',
          'keyword.operator.new',
          'keyword.operator.expression',
          'variable.language.this',
        ),
        CodeTheme.color(
          typeName,
          'entity.name.type',
          'support.type.primitive',
          'support.class',
          'support.type.property-name.json',
        ),
      ],
    };
  }
}
