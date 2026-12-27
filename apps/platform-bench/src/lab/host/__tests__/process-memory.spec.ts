import { ProcessMemory } from '../process-memory.ts';

describe('ProcessMemory', () => {
  it('reads what the kernel of Linux keeps', () => {
    // Given
    const status = 'Name:\tbun\nVmPeak:\t  999999 kB\nVmHWM:\t  204800 kB\nVmRSS:\t  102400 kB\n';

    // When / Then
    expect(ProcessMemory.parseStatus(status)).toEqual({ currentMb: 100, peakMb: 200 });
  });

  it('reads this process', async () => {
    expect((await ProcessMemory.read(process.pid)).currentMb).toBeGreaterThan(1);
  });
});
