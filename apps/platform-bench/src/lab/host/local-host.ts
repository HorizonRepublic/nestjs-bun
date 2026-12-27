import { ServerBuild } from '../build/server-build.ts';
import { TargetCatalog } from '../catalog/target-catalog.ts';
import { NoServerError } from '../errors/no-server.error.ts';
import type { ChildProcesses } from '../process/child-processes.ts';
import type { HostSample, ServerHost, StartedServer, StartRequest } from '../types/host.ts';
import type { SideReport } from '../types/result.ts';
import { MachineLoad } from './machine-load.ts';
import { ServerProcess } from './server-process.ts';
import { SideInspector } from './side-inspector.ts';
import { TargetCommand } from './target-command.ts';

/** Runs the servers on this machine, one at a time. */
export class LocalHost implements ServerHost {
  private server: ServerProcess | null = null;

  /** `address` is where servers listen, so that another machine can reach them. */
  public constructor(
    private readonly children: ChildProcesses,
    private readonly address: string,
  ) {}

  public async describe(): Promise<SideReport> {
    return SideInspector.inspect();
  }

  public async prepare(): Promise<void> {
    await ServerBuild.run(true);
  }

  public async readFreeMemoryMb(): Promise<number | null> {
    return MachineLoad.readFreeMemoryMb();
  }

  public async start(request: StartRequest): Promise<StartedServer> {
    await this.stop();

    const command = await TargetCommand.build(TargetCatalog.find(request.target), request.app);
    const place = { host: this.address, port: LocalHost.findFreePort(this.address) };

    this.server = new ServerProcess(this.children, request, command, place);

    return { ...place, startMs: await this.server.waitForAnswer() };
  }

  public async sample(): Promise<HostSample> {
    const { server } = this;

    if (server === null) throw new NoServerError();

    // First, as reading the rest takes time that would count for the server
    const cpuSeconds = await server.readCpuSeconds();
    const machine = await MachineLoad.readCpu();
    const { currentMb, peakMb } = await server.readMemory();

    return {
      exitReason: server.exitReason,
      cpuSeconds,
      machine,
      memoryMb: currentMb,
      peakMemoryMb: peakMb,
      loadAverage: MachineLoad.readLoadAverage(),
    };
  }

  public async stop(): Promise<void> {
    const { server } = this;

    this.server = null;
    await server?.stop();
  }

  private static findFreePort(hostname: string): number {
    const probe = Bun.listen({ hostname, port: 0, socket: { data: () => undefined } });
    const { port } = probe;

    probe.stop(true);

    return port;
  }
}
