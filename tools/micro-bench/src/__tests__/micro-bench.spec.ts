import { MicroBench } from '../micro-bench.ts';
import { MitataReport } from '../mitata-report.ts';

describe('MicroBench.emit', () => {
  it('warms every benchmark, then reports each one and the measuring loop', async () => {
    // Given
    const printed: string[] = [];
    let secondCalls = 0;
    let secondCallsSeenByFirst = 0;

    const write = jest.spyOn(process.stdout, 'write').mockImplementation((text) => {
      printed.push(String(text));

      return true;
    });

    MicroBench.add('first', () => {
      secondCallsSeenByFirst = Math.max(secondCallsSeenByFirst, secondCalls);
    });

    MicroBench.add('second', () => {
      secondCalls++;
    });

    // When
    try {
      await MicroBench.emit();
    } finally {
      write.mockRestore();
    }

    // Then
    const medians = MitataReport.readMedians(printed.join(''));

    expect([...medians.keys()]).toEqual(['first', 'second', MicroBench.overheadName]);
    expect(secondCallsSeenByFirst).toBeGreaterThanOrEqual(MicroBench.warmupCalls);
  }, 60_000);
});
