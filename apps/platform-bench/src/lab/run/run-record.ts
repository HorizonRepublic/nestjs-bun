import { HttpScenarios } from '../catalog/http-scenarios.ts';
import { InvalidResultFileError } from '../errors/invalid-result-file.error.ts';
import type { LabOptions } from '../types/options.ts';
import type {
  GeneratorInfo,
  LabResult,
  RunSides,
  ScenarioRecord,
  SideReport,
  SkippedPair,
} from '../types/result.ts';
import type { ClientScenario, LabScenario } from '../types/scenario.ts';
import type { LabTarget } from '../types/target.ts';
import { ResultStore } from './result-store.ts';

/** Where the load comes from now. */
interface RunGenerators {
  readonly fullLoadGenerator: GeneratorInfo;
  readonly clientGenerator: GeneratorInfo;
}

/** What is known about a run before its first measurement. */
interface RunFacts {
  readonly commandLine: string;
  readonly options: LabOptions;
  readonly server: SideReport;
  readonly load: SideReport;
  readonly scenarios: readonly LabScenario[];
  readonly targets: readonly LabTarget[];
  readonly skipped: readonly SkippedPair[];
}

/** Makes the file of a run and tells whether a run may go on with it. */
export abstract class RunRecord {
  private static readonly agentOption = / --agent[= ]/;

  public static create({ scenarios, targets, ...facts }: RunFacts): LabResult {
    const startedAt = new Date().toISOString();

    return {
      format: ResultStore.format,
      startedAt,
      updatedAt: startedAt,
      isComplete: false,
      ...facts,
      scenarios: scenarios.map((scenario) => RunRecord.describe(scenario, facts.options)),
      targets: targets.map(({ name, about }) => ({ name, about })),
      measurements: [],
    };
  }

  /** Fails when rounds made now could not stand next to those in the file. */
  public static checkResumable(
    path: string,
    { server, load, commandLine }: LabResult,
    now: RunSides,
    hasAgent: boolean,
  ): void {
    if (RunRecord.agentOption.test(commandLine) !== hasAgent) {
      const reason = hasAgent
        ? 'the run began without --agent'
        : 'the run began with --agent, so name the agent again';

      throw new InvalidResultFileError(path, reason);
    }

    const isSame =
      RunRecord.writeIdentity(server) === RunRecord.writeIdentity(now.server) &&
      RunRecord.writeIdentity(load) === RunRecord.writeIdentity(now.load);

    if (!isSame) {
      throw new InvalidResultFileError(
        path,
        'the machine, the code or a version is another one than when the run began',
      );
    }
  }

  /** Fails when a scenario would now get its load from another generator than in the file. */
  public static checkGenerators(
    path: string,
    { measurements }: LabResult,
    { fullLoadGenerator, clientGenerator }: RunGenerators,
  ): void {
    const byRequests = new Set(HttpScenarios.all.map(({ name }) => name));

    for (const { scenario, generator, problems } of measurements) {
      const present = byRequests.has(scenario) ? fullLoadGenerator : clientGenerator;
      const isSame = generator.name === present.name && generator.version === present.version;

      if (problems.length === 0 && !isSame) {
        throw new InvalidResultFileError(
          path,
          `the load of ${scenario} came from ${generator.name} ${generator.version}, and would come from ${present.name} ${present.version} now`,
        );
      }
    }
  }

  private static writeIdentity({ machine, software }: SideReport): string {
    return JSON.stringify([machine, software]);
  }

  private static describe(scenario: LabScenario, options: LabOptions): ScenarioRecord {
    const { name, group, about, packages } = scenario;

    return { name, group, about, packages, load: RunRecord.describeLoad(scenario, options) };
  }

  private static describeLoad(scenario: LabScenario, options: LabOptions): string {
    if (scenario.kind === 'clients') return RunRecord.describeClients(scenario, options);

    if (scenario.kind === 'start') {
      return `${options.isQuick ? 1 : scenario.starts} starts in each round`;
    }

    const rate = options.rate ?? scenario.rate;
    const rated = rate === undefined ? '' : `, then ${rate} requests per second`;
    const connections = options.connections ?? scenario.connections;

    return `${connections} connections at full load${rated}`;
  }

  private static describeClients({ clients }: ClientScenario, { maxClients }: LabOptions): string {
    return `${Math.min(clients, maxClients ?? clients)} clients`;
  }
}
