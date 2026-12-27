import { join } from 'node:path';
import { parseArgs } from 'node:util';
import type { ParseArgsOptionsConfig } from 'node:util';

import { ServerBuild } from '../build/server-build.ts';
import { ScenarioCatalog } from '../catalog/scenario-catalog.ts';
import { TargetCatalog } from '../catalog/target-catalog.ts';
import { InvalidLabOptionError } from '../errors/invalid-lab-option.error.ts';
import type { ProcessLimits } from '../types/host.ts';
import type { GeneratorChoice, LabOptions, RunArguments, RunPlace } from '../types/options.ts';

type RawValues = ReturnType<typeof parseArgs>['values'];

/** What holds without an option; times are in seconds where nothing else is said. */
type UsualValues = Pick<LabOptions, 'rounds' | 'settleMs' | 'generator' | 'maxClients'> &
  Readonly<Record<'warmup' | 'duration', number>>;

/** Reads the options of a run from the command line and checks every one. */
export abstract class LabArguments {
  public static readonly quickCommand = 'quick';

  private static readonly known: ParseArgsOptionsConfig = {
    scenarios: { type: 'string' },
    targets: { type: 'string' },
    rounds: { type: 'string' },
    seed: { type: 'string' },
    warmup: { type: 'string' },
    duration: { type: 'string' },
    generator: { type: 'string' },
    connections: { type: 'string' },
    rate: { type: 'string' },
    'max-clients': { type: 'string' },
    'load-threads': { type: 'string' },
    'server-cores': { type: 'string' },
    'load-cores': { type: 'string' },
    nice: { type: 'string' },
    'memory-limit': { type: 'string' },
    'min-free-memory': { type: 'string' },
    'max-minutes': { type: 'string' },
    output: { type: 'string' },
    resume: { type: 'string' },
    agent: { type: 'string' },
  };

  private static readonly resumable: readonly string[] = ['resume', 'agent', 'max-minutes'];
  private static readonly cores = /^\d+(?:-\d+)?(?:,\d+(?:-\d+)?)*$/;
  private static readonly generators: readonly GeneratorChoice[] = ['auto', 'wrk', 'built-in'];
  private static readonly msPerSecond = 1000;
  private static readonly largestNice = 19;

  private static readonly usual: Readonly<Record<'full' | 'quick', UsualValues>> = {
    full: {
      rounds: 5,
      warmup: 5,
      duration: 10,
      settleMs: 1000,
      generator: 'auto',
      maxClients: null,
    },

    // wrk measures for a second at least, which adds up over all pairs of a quick run
    quick: {
      rounds: 1,
      warmup: 0.2,
      duration: 0.3,
      settleMs: 50,
      generator: 'built-in',
      maxClients: 100,
    },
  };

  public static parse(command: string, args: readonly string[]): RunArguments {
    const { values } = parseArgs({ args: [...args], options: LabArguments.known, strict: true });
    const isQuick = command === LabArguments.quickCommand;

    if (values['resume'] !== undefined) LabArguments.checkResumed(values);

    return {
      options: LabArguments.readOptions(values, isQuick),
      place: LabArguments.readPlace(values),
    };
  }

  /** A resumed run follows its file, so any other option would do nothing. */
  private static checkResumed(raw: RawValues): void {
    const useless = Object.keys(raw).find((name) => !LabArguments.resumable.includes(name));

    if (useless !== undefined) {
      throw new InvalidLabOptionError(
        `--${useless}`,
        'no effect on a run that is resumed',
        '--resume with --agent and --max-minutes only',
      );
    }
  }

  private static readOptions(raw: RawValues, isQuick: boolean): LabOptions {
    const usual = LabArguments.usual[isQuick ? 'quick' : 'full'];

    const warmup = LabArguments.readNumber(raw, 'warmup') ?? usual.warmup;
    const duration = LabArguments.readPositive(raw, 'duration') ?? usual.duration;

    const memoryMb = LabArguments.readPositive(raw, 'memory-limit');
    const nice = LabArguments.readNice(raw);

    const limitTo = (option: string, limitMb: number | null): ProcessLimits => ({
      cores: LabArguments.readCores(raw, option),
      nice,
      memoryMb: limitMb,
    });

    return {
      isQuick,
      scenarios: ScenarioCatalog.select(LabArguments.readList(raw, 'scenarios')).map(
        ({ name }) => name,
      ),
      targets: LabArguments.readTargets(raw),
      rounds: LabArguments.readCount(raw, 'rounds') ?? usual.rounds,
      seed: LabArguments.readCount(raw, 'seed') ?? 1,
      warmupMs: warmup * LabArguments.msPerSecond,
      durationMs: duration * LabArguments.msPerSecond,
      settleMs: usual.settleMs,
      generator: LabArguments.readGenerator(raw, usual.generator),
      loadThreads: LabArguments.readCount(raw, 'load-threads') ?? 2,
      connections: LabArguments.readCount(raw, 'connections'),
      rate: LabArguments.readCount(raw, 'rate'),
      maxClients: LabArguments.readCount(raw, 'max-clients') ?? usual.maxClients,
      serverLimits: limitTo('server-cores', memoryMb),
      loadLimits: limitTo('load-cores', null),
      minFreeMemoryMb: LabArguments.readNumber(raw, 'min-free-memory') ?? 1024,
    };
  }

  private static readPlace(raw: RawValues): RunPlace {
    const resumed = LabArguments.readText(raw, 'resume');
    const day = new Date().toISOString().replaceAll(/[:.]/g, '-');
    const usualPath = join(ServerBuild.projectFolder, 'results', `${day}.json`);

    return {
      outputPath: resumed ?? LabArguments.readText(raw, 'output') ?? usualPath,
      resumes: resumed !== null,
      agentUrl: LabArguments.readText(raw, 'agent'),
      maxMinutes: LabArguments.readNumber(raw, 'max-minutes') ?? Number.POSITIVE_INFINITY,
    };
  }

  private static readText(raw: RawValues, name: string): string | null {
    const value = raw[name];

    return typeof value === 'string' && value !== '' ? value : null;
  }

  private static readList(raw: RawValues, name: string): string[] {
    return LabArguments.readText(raw, name)?.split(',') ?? [];
  }

  private static readNumber(raw: RawValues, name: string): number | null {
    const text = LabArguments.readText(raw, name);

    if (text === null) return null;

    const value = Number(text);

    if (!Number.isFinite(value) || value < 0) {
      throw new InvalidLabOptionError(`--${name}`, `"${text}"`, 'a number of 0 or more');
    }

    return value;
  }

  private static readPositive(raw: RawValues, name: string): number | null {
    const value = LabArguments.readNumber(raw, name);

    if (value === 0) throw new InvalidLabOptionError(`--${name}`, '"0"', 'a number above 0');

    return value;
  }

  private static readCount(raw: RawValues, name: string): number | null {
    const value = LabArguments.readNumber(raw, name);

    if (value !== null && (!Number.isInteger(value) || value < 1)) {
      throw new InvalidLabOptionError(`--${name}`, `"${value}"`, 'a whole number of 1 or more');
    }

    return value;
  }

  private static readNice(raw: RawValues): number | null {
    const value = LabArguments.readNumber(raw, 'nice');

    if (value !== null && (!Number.isInteger(value) || value > LabArguments.largestNice)) {
      throw new InvalidLabOptionError('--nice', `"${value}"`, 'a whole number from 0 to 19');
    }

    return value;
  }

  private static readCores(raw: RawValues, name: string): string | null {
    const text = LabArguments.readText(raw, name);

    if (text === null) return null;

    if (!LabArguments.cores.test(text)) {
      throw new InvalidLabOptionError(`--${name}`, `"${text}"`, 'cores such as 0-1 or 0,2');
    }

    return text;
  }

  private static readTargets(raw: RawValues): string[] {
    const names = LabArguments.readList(raw, 'targets');

    return names.length === 0
      ? TargetCatalog.all.map(({ name }) => name)
      : names.map((name) => TargetCatalog.find(name).name);
  }

  private static readGenerator(raw: RawValues, usual: GeneratorChoice): GeneratorChoice {
    const text = LabArguments.readText(raw, 'generator') ?? usual;
    const choice = LabArguments.generators.find((known) => known === text);

    if (choice === undefined) {
      const expected = LabArguments.generators.join(', ');

      throw new InvalidLabOptionError('--generator', `"${text}"`, `one of ${expected}`);
    }

    return choice;
  }
}
