import { TargetCatalog } from '../catalog/target-catalog.ts';
import type { HostSample, ServerHost, StartedServer, StartRequest } from '../types/host.ts';
import type { SideReport } from '../types/result.ts';
import { LabResults } from './lab-results.ts';

/** A host without processes, whose numbers a test can choose. */
export class FakeHost implements ServerHost {
  public isRunning = false;
  public freeMemoryMb: number | null = null;
  public memoryQuestions = 0;

  public async describe(): Promise<SideReport> {
    return Promise.resolve(LabResults.side);
  }

  public async prepare(): Promise<void> {
    return Promise.resolve();
  }

  public async readFreeMemoryMb(): Promise<number | null> {
    this.memoryQuestions++;

    return Promise.resolve(this.freeMemoryMb);
  }

  public async start({ target }: StartRequest): Promise<StartedServer> {
    TargetCatalog.find(target);
    this.isRunning = true;

    return Promise.resolve({ host: '127.0.0.1', port: 1, startMs: 5 });
  }

  public async sample(): Promise<HostSample> {
    return Promise.resolve({
      exitReason: null,
      cpuSeconds: 1,
      memoryMb: 50,
      peakMemoryMb: 60,
      machine: { busy: 2, total: 10, steal: 0 },
      loadAverage: 1,
    });
  }

  public async stop(): Promise<void> {
    this.isRunning = false;

    return Promise.resolve();
  }
}
