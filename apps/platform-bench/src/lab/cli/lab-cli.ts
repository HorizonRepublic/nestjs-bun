import { parseArgs } from 'node:util';

import { ScenarioCatalog } from '../catalog/scenario-catalog.ts';
import { TargetCatalog } from '../catalog/target-catalog.ts';
import { InvalidLabOptionError } from '../errors/invalid-lab-option.error.ts';
import { UnknownLabNameError } from '../errors/unknown-lab-name.error.ts';
import { HostAgent } from '../host/host-agent.ts';
import { LocalHost } from '../host/local-host.ts';
import { SideInspector } from '../host/side-inspector.ts';
import { WrkSession } from '../load/wrk-session.ts';
import { ChildProcesses } from '../process/child-processes.ts';
import { LabComparison } from '../report/lab-comparison.ts';
import { LabReport } from '../report/lab-report.ts';
import { Markdown } from '../report/markdown.ts';
import { ResultStore } from '../run/result-store.ts';
import { RunEstimate } from '../run/run-estimate.ts';
import { RunPlan } from '../run/run-plan.ts';
import type { LinePrinter } from '../types/run.ts';
import { LabArguments } from './lab-arguments.ts';
import { RunCommand } from './run-command.ts';

type CommandHandler = (args: readonly string[]) => Promise<number>;

/** The commands of the suite; each gives the exit code. */
export class LabCli {
  private static readonly program = 'bun src/lab/main.ts';
  private static readonly msPerMinute = 60_000;
  private static readonly agentPort = 4500;
  private static readonly failure = 1;

  // Addresses and folders of the user have no place in a file that gets published
  private static readonly privateOptions: readonly string[] = ['--agent', '--output'];

  private readonly children = new ChildProcesses();
  private command: RunCommand | null = null;

  private readonly handlers: Readonly<Record<string, CommandHandler>> = {
    run: async (args) => this.run('run', args),
    quick: async (args) => this.run(LabArguments.quickCommand, args),
    plan: async (args) => this.plan(args),
    list: async () => this.list(),
    doctor: async () => this.examine(),
    agent: async (args) => this.serve(args),
    report: async (args) => this.report(args),
    compare: async (args) => this.compare(args),
  };

  public constructor(private readonly print: LinePrinter) {}

  public async execute([name = '', ...args]: readonly string[]): Promise<number> {
    const handler = this.handlers[name];

    if (handler === undefined) {
      throw new UnknownLabNameError('command', name, Object.keys(this.handlers));
    }

    return handler(args);
  }

  /** Leaves nothing behind when the user or the system ends the program. */
  public async abort(): Promise<void> {
    this.children.killAll();
    await this.command?.abort();
  }

  private async run(name: string, args: readonly string[]): Promise<number> {
    const runArguments = LabArguments.parse(name, args);
    const line = [LabCli.program, name, ...LabCli.hidePrivate(args)].join(' ');

    this.command = new RunCommand(this.children, runArguments.place, this.print);

    const { end, invalid, count } = await this.command.run(runArguments, line);

    // A quick run is there to prove that all works
    const isProven = name !== LabArguments.quickCommand || (invalid === 0 && count > 0);

    return end === 'complete' && isProven ? 0 : LabCli.failure;
  }

  private async plan(args: readonly string[]): Promise<number> {
    const { options, place } = LabArguments.parse('run', args);

    if (place.resumes || place.agentUrl !== null) {
      throw new InvalidLabOptionError(
        '--resume or --agent',
        'no effect on a plan',
        'the options of a new run on this machine',
      );
    }

    const input = RunCommand.buildInput(options, { server: await SideInspector.inspect() });
    const plan = RunPlan.build(input);
    const minutes = Math.ceil(RunEstimate.sum(plan, options) / LabCli.msPerMinute);

    this.print(
      `${input.scenarios.length} scenarios on up to ${input.targets.length} targets in ${options.rounds} rounds: ${plan.length} measurements, about ${minutes} minutes.`,
    );

    return 0;
  }

  private async list(): Promise<number> {
    const scenarios = ScenarioCatalog.all.map(({ group, name, about }) => [group, name, about]);
    const targets = TargetCatalog.all.map(({ name, about }) => [name, about]);

    this.print(Markdown.formatTable(['group', 'scenario', 'what it does'], scenarios));
    this.print('');
    this.print(Markdown.formatTable(['target', 'what it is'], targets));

    return Promise.resolve(0);
  }

  /** Shows what a run would find on this machine. */
  private async examine(): Promise<number> {
    const { machine, software } = await SideInspector.inspect();
    const wrk = await WrkSession.findVersion();

    const facts = {
      ...machine,
      bun: software.bun,
      node: software.node ?? 'not found, so three targets are left out',
      wrk: wrk ?? 'not found, so the built-in generator does all the load',
      taskset: Bun.which('taskset') ?? 'not found, so processes cannot be bound to cores',
    };

    this.print(
      Markdown.formatTable(
        ['fact', 'value'],
        Object.entries(facts).map(([name, value]) => [name, String(value)]),
      ),
    );

    return 0;
  }

  /** Serves the load side of another machine until it is stopped. */
  private async serve(args: readonly string[]): Promise<number> {
    const { values } = parseArgs({
      args: [...args],
      options: {
        listen: { type: 'string', default: RunCommand.localAddress },
        port: { type: 'string', default: String(LabCli.agentPort) },
        servers: { type: 'string', default: RunCommand.localAddress },
      },
      strict: true,
    });

    const agent = new HostAgent(new LocalHost(this.children, values.servers));

    const server = agent.listen({
      hostname: values.listen,
      port: Number(values.port),
      token: process.env[HostAgent.tokenVariable] ?? '',
    });

    this.print(
      `The agent waits on ${server.hostname}:${server.port}; servers listen on ${values.servers}.`,
    );

    // Until a signal ends the process
    return Promise.withResolvers<number>().promise;
  }

  private async report(args: readonly string[]): Promise<number> {
    const { values, positionals } = parseArgs({
      args: [...args],
      options: { baseline: { type: 'string', default: LabReport.usualBaseline } },
      allowPositionals: true,
      strict: true,
    });

    const [path] = LabCli.requireFiles(positionals, 1);
    const result = await ResultStore.read(path ?? '');

    this.print(new LabReport(result, TargetCatalog.find(values.baseline).name).write());

    return 0;
  }

  private async compare(args: readonly string[]): Promise<number> {
    const { values, positionals } = parseArgs({
      args: [...args],
      options: { all: { type: 'boolean', default: false } },
      allowPositionals: true,
      strict: true,
    });

    const [before, after] = await Promise.all(
      LabCli.requireFiles(positionals, 2).map(async (path) => ResultStore.read(path)),
    );

    if (before !== undefined && after !== undefined) {
      this.print(LabComparison.write(before, after, values.all));
    }

    return 0;
  }

  /** Before the arguments are joined, as a folder may have spaces in its name. */
  private static hidePrivate(args: readonly string[]): string[] {
    return args.map((arg, index) => {
      const option = LabCli.privateOptions.find((name) => arg.startsWith(`${name}=`));

      if (option !== undefined) return `${option}=...`;

      return LabCli.privateOptions.includes(args[index - 1] ?? '') ? '...' : arg;
    });
  }

  private static requireFiles(paths: readonly string[], count: number): readonly string[] {
    if (paths.length !== count) {
      throw new InvalidLabOptionError('the command', `${paths.length} files`, `${count} of a run`);
    }

    return paths;
  }
}
