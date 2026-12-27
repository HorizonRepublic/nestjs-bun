import { ScenarioCatalog } from '../catalog/scenario-catalog.ts';
import { TargetCatalog } from '../catalog/target-catalog.ts';
import { InvalidLabOptionError } from '../errors/invalid-lab-option.error.ts';
import { HostAgent } from '../host/host-agent.ts';
import { LocalHost } from '../host/local-host.ts';
import { RemoteHost } from '../host/remote-host.ts';
import { SideInspector } from '../host/side-inspector.ts';
import { LoadSessions } from '../load/load-sessions.ts';
import { ChildProcesses } from '../process/child-processes.ts';
import { LabReport } from '../report/lab-report.ts';
import { LabRunner } from '../run/lab-runner.ts';
import { ResultStore } from '../run/result-store.ts';
import { RunPlan } from '../run/run-plan.ts';
import { RunRecord } from '../run/run-record.ts';
import { ScenarioMeter } from '../run/scenario-meter.ts';
import type { ServerHost } from '../types/host.ts';
import type { LabOptions, RunArguments, RunPlace } from '../types/options.ts';
import type { PlanInput } from '../types/plan.ts';
import type { RunSides, SkippedPair } from '../types/result.ts';
import type { LinePrinter, RunEnd, RunOutcome } from '../types/run.ts';
import type { LabTarget } from '../types/target.ts';

/** Carries out `run` and `quick`: prepares both sides, measures and writes the report. */
export class RunCommand {
  public static readonly localAddress = '127.0.0.1';

  private readonly host: ServerHost;

  public constructor(
    private readonly children: ChildProcesses,
    private readonly place: RunPlace,
    private readonly print: LinePrinter,
  ) {
    this.host =
      place.agentUrl === null
        ? new LocalHost(children, RunCommand.localAddress)
        : new RemoteHost(place.agentUrl, process.env[HostAgent.tokenVariable] ?? '');
  }

  /** Stops the server of the other machine too, as far as it can still be reached. */
  public async abort(): Promise<void> {
    if (this.place.agentUrl !== null) await this.host.stop().catch(() => undefined);
  }

  public async run({ options }: RunArguments, commandLine: string): Promise<RunOutcome> {
    // Fails now, and not in every measurement
    ChildProcesses.limit([], options.loadLimits);

    if (this.place.agentUrl === null) ChildProcesses.limit([], options.serverLimits);

    const sides = await this.inspectSides();

    // Without wrk this fails, which must leave no file of a new run behind
    const early = this.place.resumes ? null : await this.openSessions(options);
    const store = await this.openStore(options, commandLine, sides);

    // A resumed run follows the options that it began with
    const current = store.current.options;
    const sessions = early ?? (await this.openSessions(current));

    RunRecord.checkGenerators(this.place.outputPath, store.current, sessions);

    this.print('Building the servers...');
    await this.host.prepare();

    const isTogether = this.place.agentUrl === null;
    const meter = new ScenarioMeter(this.host, sessions, current, isTogether);

    const runner = new LabRunner({
      host: this.host,
      meter,
      store,
      options: current,
      report: this.print,
    });

    const plan = RunPlan.build(RunCommand.buildInput(current, sides));
    const end = await runner.run(plan, this.place.maxMinutes);

    const { measurements } = store.current;
    const invalid = measurements.filter(({ problems }) => problems.length > 0).length;

    await this.writeReport(store);
    this.print(`The run ended: ${end}. ${measurements.length} measurements, ${invalid} invalid.`);
    this.printPlaces(end);

    return { end, invalid, count: measurements.length };
  }

  private async openSessions(options: LabOptions): Promise<LoadSessions> {
    return LoadSessions.create(options.generator, {
      children: this.children,
      limits: options.loadLimits,
      threads: options.loadThreads,
    });
  }

  private async inspectSides(): Promise<RunSides> {
    const server = await this.host.describe();
    const load = this.place.agentUrl === null ? server : await SideInspector.inspect();

    if (server.software.commit !== load.software.commit) {
      throw new InvalidLabOptionError(
        '--agent',
        `the commit ${server.software.commit}`,
        `${load.software.commit} on both machines, as both have to know the same scenarios`,
      );
    }

    return { server, load };
  }

  private async openStore(
    options: LabOptions,
    commandLine: string,
    sides: RunSides,
  ): Promise<ResultStore> {
    const { outputPath, resumes, agentUrl } = this.place;

    if (resumes) {
      const store = await ResultStore.resume(outputPath);

      RunRecord.checkResumable(outputPath, store.current, sides, agentUrl !== null);

      return store;
    }

    const input = RunCommand.buildInput(options, sides);

    return ResultStore.create(
      outputPath,
      RunRecord.create({
        commandLine,
        options,
        ...sides,
        scenarios: input.scenarios,
        targets: input.targets,
        skipped: [...RunPlan.listSkipped(input), ...RunCommand.listWithoutNode(options, sides)],
      }),
    );
  }

  /** The scenarios and targets of a run, without those that need a missing Node.js. */
  public static buildInput(options: LabOptions, { server }: Pick<RunSides, 'server'>): PlanInput {
    const { rounds, seed } = options;

    return {
      scenarios: ScenarioCatalog.select(options.scenarios),
      targets: RunCommand.listTargets(options).filter(
        ({ runtime }) => runtime !== 'node' || server.software.node !== null,
      ),
      rounds,
      seed,
    };
  }

  private static listTargets({ targets }: LabOptions): LabTarget[] {
    return targets.map((name) => TargetCatalog.find(name));
  }

  private static listWithoutNode(options: LabOptions, { server }: RunSides): SkippedPair[] {
    if (server.software.node !== null) return [];

    return RunCommand.listTargets(options)
      .filter(({ runtime }) => runtime === 'node')
      .map(({ name }) => ({ scenario: 'all', target: name, reason: 'Node.js is not installed' }));
  }

  private get reportPath(): string {
    return this.place.outputPath.replace(/(?:\.json)?$/, '.md');
  }

  private async writeReport({ current }: ResultStore): Promise<void> {
    await Bun.write(this.reportPath, new LabReport(current, LabReport.usualBaseline).write());
  }

  private printPlaces(end: RunEnd): void {
    const { outputPath, agentUrl } = this.place;
    const agent = agentUrl === null ? '' : ' --agent <url>';

    this.print(`Numbers: ${outputPath}\nReport: ${this.reportPath}`);

    if (end !== 'complete') this.print(`Go on with: run --resume ${outputPath}${agent}`);
  }
}
