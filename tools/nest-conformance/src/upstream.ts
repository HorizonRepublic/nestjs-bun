import { ConformanceConfig } from './config.ts';
import { UpstreamFetchError } from './errors/upstream-fetch.error.ts';
import type { Fetcher, SyncPlan, UpstreamFile } from './types/sync.ts';
import type { Tree, TreeEntry } from './types/upstream.ts';

/** The upstream NestJS repository on GitHub. */
export abstract class UpstreamRepository {
  private static readonly licensePath = 'LICENSE';
  private static readonly fileEntryType = 'blob';
  private static readonly tokenVariable = 'GITHUB_TOKEN';
  private static readonly apiMediaType = 'application/vnd.github+json';

  /** Downloads the files of the planned upstream folders at the planned tag. */
  public static async fetchFiles(plan: SyncPlan, fetcher: Fetcher): Promise<UpstreamFile[]> {
    const paths = await UpstreamRepository.listPaths(plan, fetcher);

    return Promise.all(paths.map((path) => UpstreamRepository.fetchFile(plan.tag, path, fetcher)));
  }

  /** The upstream LICENSE text, kept next to the copied files. */
  public static async fetchLicense(tag: string, fetcher: Fetcher): Promise<string> {
    const license = await UpstreamRepository.fetchFile(
      tag,
      UpstreamRepository.licensePath,
      fetcher,
    );

    return license.content;
  }

  private static async listPaths(plan: SyncPlan, fetcher: Fetcher): Promise<string[]> {
    const { apiOrigin, repository } = ConformanceConfig.upstream;
    const url = `${apiOrigin}/repos/${repository}/git/trees/${plan.tag}?recursive=1`;

    const body = await UpstreamRepository.fetchChecked(
      url,
      fetcher,
      UpstreamRepository.buildApiHeaders(),
    );

    const tree = UpstreamRepository.readTree(JSON.parse(body));

    if (tree.truncated) throw new UpstreamFetchError(url, 'GitHub truncated the file tree');

    const paths = tree.entries
      .filter((entry) => entry.type === UpstreamRepository.fileEntryType)
      .map((entry) => entry.path)
      .filter((path) => UpstreamRepository.isPlanned(path, plan));

    if (paths.length === 0) throw new UpstreamFetchError(url, 'none of the planned folders exist');

    return paths;
  }

  private static buildApiHeaders(): Record<string, string> {
    const token = process.env[UpstreamRepository.tokenVariable];
    const accept = { accept: UpstreamRepository.apiMediaType };

    return token === undefined ? accept : { ...accept, authorization: `Bearer ${token}` };
  }

  private static isPlanned(path: string, { folders, skipped }: SyncPlan): boolean {
    const isInside = folders.some((folder) => path === folder || path.startsWith(`${folder}/`));

    return isInside && skipped?.test(path) !== true;
  }

  private static readTree(body: unknown): Tree {
    const isObject = typeof body === 'object' && body !== null;
    const tree = isObject && 'tree' in body ? body.tree : [];
    const truncated = isObject && 'truncated' in body && body.truncated === true;

    const entries = Array.isArray(tree)
      ? tree.filter((entry) => UpstreamRepository.isTreeEntry(entry))
      : [];

    return { entries, truncated };
  }

  private static isTreeEntry(value: unknown): value is TreeEntry {
    const isObject = typeof value === 'object' && value !== null;
    const hasPath = isObject && 'path' in value && typeof value.path === 'string';
    const hasType = isObject && 'type' in value && typeof value.type === 'string';

    return hasPath && hasType;
  }

  private static async fetchFile(
    tag: string,
    path: string,
    fetcher: Fetcher,
  ): Promise<UpstreamFile> {
    const { rawOrigin, repository } = ConformanceConfig.upstream;
    const url = `${rawOrigin}/${repository}/${tag}/${path}`;
    const content = await UpstreamRepository.fetchChecked(url, fetcher, {});

    return { path, content };
  }

  private static async fetchChecked(
    url: string,
    fetcher: Fetcher,
    headers: Record<string, string>,
  ): Promise<string> {
    const response = await fetcher(url, { headers });

    if (!response.ok) throw new UpstreamFetchError(url, `HTTP ${response.status}`);

    return response.text();
  }
}
