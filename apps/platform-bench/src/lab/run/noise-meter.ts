import type { HostSample } from '../types/host.ts';
import type { LoadOutcome } from '../types/load.ts';
import type { RoundNoise } from '../types/result.ts';

/** Tells from the samples around a load what else kept the machine busy. */
export abstract class NoiseMeter {
  private static readonly percent = 100;
  private static readonly stealLimit = 1;
  private static readonly foreignLimit = 5;
  private static readonly generatorLimit = 90;
  private static readonly busyServer = 0.8;

  /** `isTogether` says that the generator runs on the machine of the server. */
  public static measure(
    before: HostSample,
    after: HostSample,
    outcome: LoadOutcome,
    isTogether: boolean,
  ): RoundNoise {
    const total = after.machine.total - before.machine.total;
    const own = after.cpuSeconds - before.cpuSeconds + (isTogether ? outcome.cpuSeconds : 0);
    const foreign = after.machine.busy - before.machine.busy - own;
    const steal = (after.machine.steal ?? 0) - (before.machine.steal ?? 0);
    const available = outcome.seconds * outcome.threads;

    return {
      stealPercent: after.machine.steal === null ? null : NoiseMeter.toPercent(steal, total),
      foreignPercent: Math.max(0, NoiseMeter.toPercent(foreign, total)),
      generatorPercent: NoiseMeter.toPercent(outcome.cpuSeconds, available),
      loadAverage: after.loadAverage,
    };
  }

  /** Reasons to doubt a round; `isFullLoad` when the server should have been the limit. */
  public static warn(noise: RoundNoise, serverCores: number, isFullLoad: boolean): string[] {
    const { stealPercent, foreignPercent, generatorPercent } = noise;
    const isGeneratorBusy = isFullLoad && generatorPercent > NoiseMeter.generatorLimit;
    const isNobodyBusy = isFullLoad && !isGeneratorBusy && serverCores < NoiseMeter.busyServer;

    return [
      ...((stealPercent ?? 0) > NoiseMeter.stealLimit
        ? ['the hypervisor gave CPU time to other machines']
        : []),
      ...(foreignPercent > NoiseMeter.foreignLimit ? ['other processes were busy'] : []),
      ...(isGeneratorBusy ? ['the generator was at its limit, so the server may be faster'] : []),
      ...(isNobodyBusy ? ['neither the server nor the generator was busy'] : []),
    ];
  }

  private static toPercent(part: number, whole: number): number {
    return whole <= 0 ? 0 : (part / whole) * NoiseMeter.percent;
  }
}
