import { LabResults } from '../../testing/lab-results.ts';
import { LabReport } from '../lab-report.ts';

const { target } = LabResults;

describe('LabReport', () => {
  it('shows medians with their range and the ratio to the baseline', () => {
    // Given
    const result = LabResults.build({
      [target]: [{ throughput: 200 }, { throughput: 220 }, { throughput: 210 }],
      express: [{ throughput: 100 }, { throughput: 105 }, { throughput: 90 }],
    });

    // When
    const report = new LabReport(result, 'express').write();

    // Then
    expect(report).toContain('| target | x express | per second | rounds |');
    expect(report).toContain(`| ${target} | 2.10 | 210 (200-220) | 3/5 |`);
    expect(report).toContain('| express | 1.00 | 100 (90-105) | 3/5 |');
    expect(report).toContain('With helmet 9.0.0.');
  });

  it('tells when a number comes from a part of the rounds', () => {
    // Given
    const result = LabResults.build({
      [target]: [
        { throughput: 1, ratedP99Us: 10 },
        { throughput: 1, ratedP99Us: 20 },
        { throughput: 1 },
      ],
    });

    // When / Then
    expect(new LabReport(result, 'express').write()).toContain('15 (10-20), 2 of 3 rounds |');
  });

  it('marks a ratio that the spread explains', () => {
    // Given
    const result = LabResults.build({
      [target]: [{ throughput: 100 }, { throughput: 120 }],
      express: [{ throughput: 110 }, { throughput: 90 }],
    });

    // When / Then
    expect(new LabReport(result, 'express').write()).toContain(`| ${target} | ~1.10 |`);
  });

  it('keeps invalid rounds out of the tables and lists them', () => {
    // Given
    const good = LabResults.buildMeasurement({ values: { throughput: 100 }, warnings: ['noise'] });

    const bad = LabResults.buildMeasurement({
      round: 2,
      values: { throughput: 900 },
      problems: ['the status is 500, not 200'],
    });

    const result = LabResults.build(
      { [target]: [] },
      {
        isComplete: false,
        measurements: [good, bad],
        skipped: [{ scenario: 'graphql', target: 'hono', reason: 'has none' }],
      },
    );

    // When
    const report = new LabReport(result, 'express').write();

    // Then
    expect(report).toContain(`| ${target} | - | 100 | 1/5 |`);
    expect(report).toContain('the status is 500, not 200');
    expect(report).toContain('| noise | 1 | json-small |');
    expect(report).toContain('| hono | has none | graphql |');
    expect(report).toContain('did not reach its end');
  });

  it('warns that a quick run says nothing about speed', () => {
    // Given
    const options = { ...LabResults.buildOptions(), isQuick: true };

    // When / Then
    expect(new LabReport(LabResults.build({}, { options }), 'express').write()).toContain(
      'Its numbers mean nothing',
    );
  });
});
