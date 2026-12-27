import { UnknownLabNameError } from '../errors/unknown-lab-name.error.ts';
import type {
  ClientAction,
  ClientProtocol,
  ClientScenario,
  LabScenario,
} from '../types/scenario.ts';
import { HttpScenarios } from './http-scenarios.ts';

/** Every scenario in the order of the report. */
export abstract class ScenarioCatalog {
  private static readonly fewClients = 1000;
  private static readonly manyClients = 10_000;

  public static readonly all: readonly LabScenario[] = [
    ...HttpScenarios.all,
    ...ScenarioCatalog.buildGateway('ws', 'websocket', 'messages'),
    ...ScenarioCatalog.buildGateway('socket.io', 'socket.io', 'rooms'),
    {
      kind: 'clients',
      name: 'events-idle-1000',
      group: 'events',
      about: '1,000 clients of server-sent events, each getting one event a second',
      app: 'events',
      packages: [],
      protocol: 'events',
      action: 'idle',
      clients: ScenarioCatalog.fewClients,
    },
    {
      kind: 'start',
      name: 'start',
      group: 'process',
      about: 'from process start until json-small is answered, and the memory at that point',
      app: 'core',
      packages: [],
      ...HttpScenarios.greeting,
      starts: 10,
      isForExecutables: true,
    },
  ];

  /** The scenarios of these names or groups, in the order of the catalog; all without any. */
  public static select(names: readonly string[]): readonly LabScenario[] {
    const known = new Set(ScenarioCatalog.all.flatMap(({ name, group }) => [name, group]));
    const unknown = names.find((name) => !known.has(name));

    if (unknown !== undefined) {
      throw new UnknownLabNameError('scenario or group', unknown, [...known]);
    }

    return names.length === 0
      ? ScenarioCatalog.all
      : ScenarioCatalog.all.filter(
          ({ name, group }) => names.includes(name) || names.includes(group),
        );
  }

  private static buildGateway(
    group: string,
    protocol: ClientProtocol,
    app: string,
  ): ClientScenario[] {
    const packages =
      protocol === 'websocket'
        ? ['@nestjs/websockets', '@nestjs/platform-ws']
        : [
            '@nestjs/websockets',
            '@nestjs/platform-socket.io',
            'socket.io',
            '@socket.io/bun-engine',
          ];

    const build = (
      action: ClientAction,
      clients: number,
      about: string,
      name = `${group}-${action}`,
    ): ClientScenario => ({
      kind: 'clients',
      name,
      group,
      about,
      app,
      packages,
      protocol,
      action,
      clients,
    });

    const { fewClients, manyClients } = ScenarioCatalog;

    return [
      build('echo', 64, '64 clients, each sending its next message when the last one comes back'),
      build('broadcast', 100, 'a message to 100 clients, the next one when all have received it'),
      build('connect', 32, '32 clients at a time connect, get one answer and disconnect'),
      build('idle', fewClients, '1,000 clients that send nothing', `${group}-idle-1000`),
      build('idle', manyClients, '10,000 clients that send nothing', `${group}-idle-10000`),
    ];
  }
}
