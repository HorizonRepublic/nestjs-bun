import { ServerBuild } from '../../build/server-build.ts';
import { HttpScenarios } from '../../catalog/http-scenarios.ts';
import { ScenarioCatalog } from '../../catalog/scenario-catalog.ts';
import { LabArguments } from '../../cli/lab-arguments.ts';
import { LocalHost } from '../../host/local-host.ts';
import { LoadSessions } from '../../load/load-sessions.ts';
import { ChildProcesses } from '../../process/child-processes.ts';
import { GreetingServer } from '../../testing/greeting-server.ts';
import type { HostSample } from '../../types/host.ts';
import type { HttpScenario, LabScenario } from '../../types/scenario.ts';
import { ScenarioMeter } from '../scenario-meter.ts';

const { options } = LabArguments.parse(LabArguments.quickCommand, ['--max-clients', '20']);
const target = 'bun-serve';

const findScenario = (name: string): LabScenario => {
  const [scenario] = ScenarioCatalog.select([name]);

  if (scenario === undefined) throw new TypeError(`No scenario "${name}".`);

  return scenario;
};

/** Its servers are gone whenever somebody looks. */
class LosingHost extends LocalHost {
  public override async sample(): Promise<HostSample> {
    return { ...(await super.sample()), exitReason: 'it ended with the code 1' };
  }
}

// Real processes on both sides, as only they show that the parts fit together
describe('ScenarioMeter', () => {
  const children = new ChildProcesses();
  const host = new LocalHost(children, GreetingServer.host);
  let sessions: LoadSessions;
  let sut: ScenarioMeter;

  beforeAll(async () => {
    await ServerBuild.run(false);

    sessions = await LoadSessions.create('built-in', {
      children,
      limits: options.loadLimits,
      threads: 2,
    });

    sut = new ScenarioMeter(host, sessions, options, true);
  }, 60_000);

  afterAll(() => {
    children.killAll();
  });

  it.each([
    ['json-small', ['throughput', 'cpuUs', 'p999Us', 'memoryPeakMb']],
    ['stream', ['throughput']],
    ['ws-echo', ['throughput', 'p50Us']],
    ['ws-broadcast', ['throughput']],
    ['ws-connect', ['throughput']],
    ['socket.io-idle-1000', ['clientKb', 'idleCpuPercent']],
    ['events-idle-1000', ['clientKb']],
    ['start', ['startMs', 'memoryIdleMb']],
  ])(
    'measures %s',
    async (name, metrics) => {
      // When
      const { problems, values } = await sut.measure(findScenario(name), target);

      // Then
      expect(problems).toEqual([]);
      expect(Object.keys(values)).toEqual(expect.arrayContaining(metrics));
    },
    30_000,
  );

  it('gives the latency at a rate, or says that the server fell behind', async () => {
    // When
    const { problems, values, warnings } = await sut.measure(findScenario('json-small'), target);

    // Then: on a busy machine it may fall behind, which is no mistake
    const isBehind = warnings.some((warning) => warning.includes('did not keep up'));

    expect(problems).toEqual([]);
    expect('ratedP50Us' in values).toBe(!isBehind);
  }, 30_000);

  it('gives no numbers for a wrong answer', async () => {
    // Given
    const [right] = HttpScenarios.all;

    if (right === undefined) throw new TypeError('There are no scenarios.');

    const wrong: HttpScenario = {
      ...right,
      expected: { status: 200, headers: {}, body: 'something else' },
    };

    // When
    const { problems, values } = await sut.measure(wrong, target);

    // Then
    expect(problems).toEqual([expect.stringContaining('the body')]);
    expect(values).toEqual({});
  }, 30_000);

  it('tells of a server that is gone after its first answer', async () => {
    // Given
    const losing = new LosingHost(children, GreetingServer.host);
    const meter = new ScenarioMeter(losing, sessions, options, true);

    // When
    const { problems } = await meter.measure(findScenario('start'), target);

    // Then
    expect(problems).toEqual(['the server is gone: it ended with the code 1']);
  }, 30_000);

  it('tells why a server does not start', async () => {
    // Given
    const unknown: LabScenario = { ...findScenario('json-small'), app: 'none' };

    // When
    const { problems } = await sut.measure(unknown, target);

    // Then
    expect(problems).toEqual([expect.stringContaining('Unknown application "none"')]);
  }, 30_000);
});
