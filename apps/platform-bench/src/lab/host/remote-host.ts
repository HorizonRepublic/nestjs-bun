import { AgentFailedError } from '../errors/agent-failed.error.ts';
import type { HostSample, ServerHost, StartedServer, StartRequest } from '../types/host.ts';
import type { SideReport } from '../types/result.ts';
import { HostAgent } from './host-agent.ts';

/** Runs the servers on another machine, through the agent there. */
export class RemoteHost implements ServerHost {
  private static readonly timeoutMs = 300_000;

  /** Often enough for the lease of the agent, also when one order gets lost. */
  private static readonly aliveMs = 60_000;

  private alive: NodeJS.Timeout | undefined;

  public constructor(
    private readonly url: string,
    private readonly token: string,
    private readonly aliveMs: number = RemoteHost.aliveMs,
  ) {}

  public async describe(): Promise<SideReport> {
    return this.order<SideReport>('describe');
  }

  public async prepare(): Promise<void> {
    await this.order('prepare');
  }

  public async readFreeMemoryMb(): Promise<number | null> {
    return this.order<number | null>('free-memory');
  }

  public async start(request: StartRequest): Promise<StartedServer> {
    clearInterval(this.alive);

    // A long load has no orders, and the agent would take this side for gone
    this.alive = setInterval(() => {
      void this.readFreeMemoryMb().catch(() => null);
    }, this.aliveMs);

    try {
      return await this.order<StartedServer>('start', request);
    } catch (error) {
      // It would keep the lease of an agent whose server nobody uses
      clearInterval(this.alive);

      throw error;
    }
  }

  public async sample(): Promise<HostSample> {
    return this.order<HostSample>('sample');
  }

  public async stop(): Promise<void> {
    clearInterval(this.alive);
    await this.order('stop');
  }

  // oxlint-disable-next-line typescript/no-unnecessary-type-parameters -- names what the agent sends
  private async order<Answer>(name: string, details: object = {}): Promise<Answer> {
    const response = await fetch(new URL(name, this.url), {
      method: 'POST',
      headers: { authorization: HostAgent.writeAuthorization(this.token) },
      body: JSON.stringify(details),
      signal: AbortSignal.timeout(RemoteHost.timeoutMs),
    });

    if (!response.ok) throw new AgentFailedError(name, response.status, await response.text());

    const answer: Answer = JSON.parse(await response.text());

    return answer;
  }
}
