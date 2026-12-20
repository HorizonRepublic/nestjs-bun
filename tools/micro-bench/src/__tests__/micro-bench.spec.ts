import { MicroBench } from '../micro-bench.ts';
import { MitataReport } from '../mitata-report.ts';

describe('MicroBench.emit', () => {
  it('prints a report with every added benchmark and the measuring loop', async () => {
    // Given
    const printed: string[] = [];

    const write = jest.spyOn(process.stdout, 'write').mockImplementation((text) => {
      printed.push(String(text));

      return true;
    });

    MicroBench.add('add', () => {
      MicroBench.keep(1 + 1);
    });

    // When
    try {
      await MicroBench.emit();
    } finally {
      write.mockRestore();
    }

    // Then
    const medians = MitataReport.readMedians(printed.join(''));

    expect([...medians.keys()]).toEqual(['add', MicroBench.overheadName]);
  }, 60_000);
});
