import type { MetricInfo } from '../types/metrics.ts';

/** Every number that a measurement may have, in the order of the report. */
export abstract class Metrics {
  public static readonly throughput = 'throughput';
  public static readonly p50 = 'p50Us';
  public static readonly p90 = 'p90Us';
  public static readonly p99 = 'p99Us';
  public static readonly p999 = 'p999Us';
  public static readonly ratedP50 = 'ratedP50Us';
  public static readonly ratedP90 = 'ratedP90Us';
  public static readonly ratedP99 = 'ratedP99Us';
  public static readonly ratedP999 = 'ratedP999Us';
  public static readonly cpu = 'cpuUs';
  public static readonly serverCores = 'serverCores';
  public static readonly start = 'startMs';
  public static readonly memoryIdle = 'memoryIdleMb';
  public static readonly memoryPeak = 'memoryPeakMb';
  public static readonly memoryAfter = 'memoryAfterMb';
  public static readonly clientMemory = 'clientKb';
  public static readonly idleCpu = 'idleCpuPercent';

  private static readonly usualChange = 0.02;
  private static readonly tailChange = 0.1;

  public static readonly all: readonly MetricInfo[] = [
    Metrics.define(Metrics.throughput, 'per second', 0, true),
    Metrics.define(Metrics.cpu, 'CPU us each', 2),
    Metrics.define(Metrics.serverCores, 'cores used', 2),
    Metrics.define(Metrics.ratedP50, 'p50 us at rate', 0, false, Metrics.tailChange),
    Metrics.define(Metrics.ratedP90, 'p90 us at rate', 0, false, Metrics.tailChange),
    Metrics.define(Metrics.ratedP99, 'p99 us at rate', 0, false, Metrics.tailChange),
    Metrics.define(Metrics.ratedP999, 'p99.9 us at rate', 0, false, Metrics.tailChange),
    Metrics.define(Metrics.p50, 'p50 us at full load', 0),
    Metrics.define(Metrics.p90, 'p90 us at full load', 0),
    Metrics.define(Metrics.p99, 'p99 us at full load', 0, false, Metrics.tailChange),
    Metrics.define(Metrics.p999, 'p99.9 us at full load', 0, false, Metrics.tailChange),
    Metrics.define(Metrics.start, 'start ms', 0),
    Metrics.define(Metrics.clientMemory, 'KB per client', 1),
    Metrics.define(Metrics.idleCpu, 'CPU % while quiet', 1, false, Metrics.tailChange),
    Metrics.define(Metrics.memoryIdle, 'MB idle', 0),
    Metrics.define(Metrics.memoryPeak, 'MB peak', 0),
    Metrics.define(Metrics.memoryAfter, 'MB after', 0),
  ];

  private static define(
    key: string,
    label: string,
    digits: number,
    isHigherBetter = false,
    smallestChange = Metrics.usualChange,
  ): MetricInfo {
    return { key, label, digits, isHigherBetter, smallestChange };
  }
}
