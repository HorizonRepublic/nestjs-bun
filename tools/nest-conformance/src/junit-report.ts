/** Reads the JUnit XML that `bun test --reporter=junit` writes. */
export abstract class JunitReport {
  private static readonly testCase = /<testcase\b([^>]*?)(\/>|>([\s\S]*?)<\/testcase>)/g;
  private static readonly outcome = /<(failure|error|skipped)\b/;
  private static readonly caseSeparator = ' > ';

  private static readonly entities: Record<string, string> = {
    '&quot;': '"',
    '&apos;': "'",
    '&lt;': '<',
    '&gt;': '>',
    '&amp;': '&',
  };

  /** Ids of the cases that passed: file, describe path and name. */
  public static readPassingCases(xml: string): string[] {
    const passing: string[] = [];

    for (const [, attributes = '', , body = ''] of xml.matchAll(JunitReport.testCase)) {
      if (JunitReport.outcome.test(body)) continue;

      passing.push(JunitReport.buildCaseId(attributes));
    }

    return passing;
  }

  /** The files that reported any case; one that fails to load reports none. */
  public static listFiles(xml: string): Set<string> {
    return new Set(
      [...xml.matchAll(JunitReport.testCase)].map(([, attributes = '']) =>
        JunitReport.readAttribute(attributes, 'file'),
      ),
    );
  }

  private static buildCaseId(attributes: string): string {
    const parts = ['file', 'classname', 'name'].map((name) =>
      JunitReport.readAttribute(attributes, name),
    );

    return parts.join(JunitReport.caseSeparator);
  }

  private static readAttribute(attributes: string, name: string): string {
    const match = new RegExp(`\\b${name}="([^"]*)"`).exec(attributes);

    return JunitReport.decode(match?.[1] ?? '');
  }

  // Bun escapes names twice, so decoding repeats until the text stops changing
  private static decode(text: string): string {
    const decoded = text.replaceAll(
      /&(quot|apos|lt|gt|amp);/g,
      (entity) => JunitReport.entities[entity] ?? entity,
    );

    return decoded === text ? text : JunitReport.decode(decoded);
  }
}
