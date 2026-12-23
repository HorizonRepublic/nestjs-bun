import { JunitReport } from '../junit-report.ts';

const report = `<?xml version="1.0" encoding="UTF-8"?>
<testsuites name="bun test" tests="4">
  <testsuite name="e2e/a.spec.ts" file="e2e/a.spec.ts">
    <testsuite name="Routes (node)" file="e2e/a.spec.ts">
      <testcase name="serves &amp;quot;/&amp;quot;" classname="Routes (node)" file="e2e/a.spec.ts" line="3" />
      <testcase name="answers 404" classname="Routes (node)" file="e2e/a.spec.ts" line="9">
        <failure type="AssertionError" message="expected 404">AssertionError</failure>
      </testcase>
      <testcase name="throws" classname="Routes (node)" file="e2e/a.spec.ts" line="12">
        <error message="boom" />
      </testcase>
      <testcase name="is skipped" classname="Routes (node)" file="e2e/a.spec.ts" line="15">
        <skipped />
      </testcase>
    </testsuite>
  </testsuite>
</testsuites>
`;

describe('JunitReport.readPassingCases', () => {
  it('lists passing cases by file, describe path and name, decoding escaped names', () => {
    expect(JunitReport.readPassingCases(report)).toEqual([
      'e2e/a.spec.ts > Routes (node) > serves "/"',
    ]);
  });

  it('finds no cases in a report without any', () => {
    expect(JunitReport.readPassingCases('<testsuites />')).toEqual([]);
  });
});

describe('JunitReport.readFailingCases', () => {
  it('lists failures and errors, but no skipped case', () => {
    expect(JunitReport.readFailingCases(report)).toEqual([
      'e2e/a.spec.ts > Routes (node) > answers 404',
      'e2e/a.spec.ts > Routes (node) > throws',
    ]);
  });
});

describe('JunitReport.listFiles', () => {
  it.each(['(unnamed)', '(unhandled error)'])('does not count the placeholder %s', (name) => {
    const placeholder = `<testcase name="${name}" file="e2e/b.spec.ts"><failure /></testcase>`;

    expect(JunitReport.listFiles(placeholder).size).toBe(0);
  });

  it('lists each file once, also one whose cases all fail', () => {
    expect([...JunitReport.listFiles(report)]).toEqual(['e2e/a.spec.ts']);
  });
});
