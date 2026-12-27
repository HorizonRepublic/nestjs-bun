import { Site } from './site.ts';

interface ArticlePage {
  readonly path: string;
  readonly title: string;
  readonly description: string | undefined;
  readonly lastUpdated: Date | undefined;
}

type Node = Readonly<Record<string, unknown>>;

/** What search engines are told of a page, in the terms of schema.org. */
export abstract class StructuredData {
  private static readonly context = 'https://schema.org';
  private static readonly publisher: Node = {
    '@type': 'Organization',
    name: 'Horizon Republic',
    url: 'https://github.com/HorizonRepublic',
    logo: new URL('/icon-512.png', Site.url).href,
  };

  /** The first page speaks for the site and for the packages. */
  public static describeSite(): Node[] {
    return [
      {
        '@context': StructuredData.context,
        '@type': 'WebSite',
        name: Site.name,
        alternateName: ['NestJS on Bun', '@nestjs-bun'],
        url: Site.url,
        description: Site.summary,
        inLanguage: 'en',
        publisher: StructuredData.publisher,
      },
      {
        '@context': StructuredData.context,
        '@type': 'SoftwareSourceCode',
        name: Site.name,
        description: Site.summary,
        codeRepository: Site.repository,
        programmingLanguage: 'TypeScript',
        runtimePlatform: 'Bun',
        license: `${Site.repository}/blob/main/LICENSE`,
        author: StructuredData.publisher,
      },
    ];
  }

  public static describeArticle(page: ArticlePage): Node[] {
    const url = new URL(page.path, Site.url).href;

    return [
      {
        '@context': StructuredData.context,
        '@type': 'TechArticle',
        headline: page.title,
        description: page.description,
        url,
        inLanguage: 'en',
        dateModified: page.lastUpdated?.toISOString(),
        isPartOf: { '@type': 'WebSite', name: Site.name, url: Site.url },
        publisher: StructuredData.publisher,
      },
      {
        '@context': StructuredData.context,
        '@type': 'BreadcrumbList',
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: Site.name, item: new URL('/', Site.url).href },
          { '@type': 'ListItem', position: 2, name: page.title, item: url },
        ],
      },
    ];
  }

  /** Safe inside of a script element, whatever a title says. */
  public static write(nodes: readonly Node[]): string {
    return JSON.stringify(nodes).replaceAll('<', String.raw`\u003c`);
  }
}
