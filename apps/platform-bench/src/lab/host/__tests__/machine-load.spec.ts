import { MachineLoad } from '../machine-load.ts';

describe('MachineLoad', () => {
  it('keeps the time that the hypervisor took apart', () => {
    // Given: user nice system idle iowait irq softirq steal guest
    const stat = 'cpu  100 200 300 4000 50 6 7 80 90 0\ncpu0 1 2 3 4\n';

    // When / Then
    expect(MachineLoad.parseStat(stat, 100)).toEqual({ busy: 6.13, steal: 0.8, total: 47.43 });
  });

  it('reads this machine', async () => {
    // When
    const { busy, total } = await MachineLoad.readCpu();

    // Then
    expect(busy).toBeGreaterThan(0);
    expect(total).toBeGreaterThan(busy);
    expect(MachineLoad.readLoadAverage()).toBeGreaterThanOrEqual(0);
  });
});
