import { existsSync } from 'node:fs';

interface MenuGroup {
  readonly label: string;
  readonly pages: readonly string[];
}

interface SidebarGroup {
  label: string;
  items: string[];
}

/** The pages in the order in which they are read: the menu, "next" and llms.txt follow it. */
export abstract class Menu {
  private static readonly content = new URL('../content/docs/', import.meta.url);

  /** Has no menu of its own, and stands in none. */
  public static readonly landing = 'index';

  /** Stand above the groups. */
  public static readonly first: readonly string[] = [
    'introduction',
    'benchmarks',
    'package-compatibility',
  ];

  public static readonly groups: readonly MenuGroup[] = [
    {
      label: 'Overview',
      pages: [
        'first-steps',
        'running-on-bun',
        'request-and-response',
        'middleware',
        'testing',
        'common-errors',
      ],
    },
    {
      label: 'Coming to Bun',
      pages: [
        'coming-to-bun/from-express',
        'coming-to-bun/from-fastify',
        'coming-to-bun/from-the-node-adapter',
      ],
    },
    {
      label: 'HTTP',
      pages: [
        'http/body-parsing',
        'http/file-upload',
        'http/sending-files',
        'http/streaming',
        'http/proxies',
      ],
    },
    {
      label: 'WebSockets',
      pages: [
        'websockets/gateways',
        'websockets/authentication',
        'websockets/socket-io',
        'websockets/slow-clients',
        'websockets/graphql-subscriptions',
      ],
    },
    {
      label: 'Production',
      pages: [
        'production/deployment',
        'production/graceful-shutdown',
        'production/limits-and-timeouts',
        'production/performance',
        'production/observability',
      ],
    },
    {
      label: 'API reference',
      pages: ['reference/platform', 'reference/platform-ws', 'reference/platform-socket-io'],
    },
  ];

  /** For Starlight; pages that are not written yet are left out, and the check names them. */
  public static buildSidebar(): (string | SidebarGroup)[] {
    const groups = Menu.groups.map(({ label, pages }) => ({
      label,
      items: pages.filter((page) => Menu.isWritten(page)),
    }));

    return [...Menu.first, ...groups.filter(({ items }) => items.length > 0)];
  }

  public static isWritten(page: string): boolean {
    return ['md', 'mdx'].some((extension) =>
      existsSync(new URL(`${page}.${extension}`, Menu.content)),
    );
  }
}
