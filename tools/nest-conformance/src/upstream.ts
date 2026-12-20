import { upstreamSource } from './config.ts';
import { UpstreamFetchError } from './errors/upstream-fetch.error.ts';
import type { Fetcher, SyncPlan, UpstreamFile } from './types/sync.ts';

interface TreeEntry {
  path: string;
  type: string;
}

interface Tree {
  entries: TreeEntry[];
  truncated: boolean;
}

/** Downloads the files of the planned upstream folders at the planned tag. */
export const fetchUpstreamFiles = async (
  plan: SyncPlan,
  fetcher: Fetcher,
): Promise<UpstreamFile[]> => {
  const paths = await listUpstreamPaths(plan, fetcher);

  return Promise.all(paths.map((path) => fetchUpstreamFile(plan.tag, path, fetcher)));
};

/** The upstream LICENSE text, kept next to the copied files. */
export const fetchUpstreamLicense = async (tag: string, fetcher: Fetcher): Promise<string> => {
  const license = await fetchUpstreamFile(tag, 'LICENSE', fetcher);

  return license.content;
};

const listUpstreamPaths = async (plan: SyncPlan, fetcher: Fetcher): Promise<string[]> => {
  const { apiOrigin, repository } = upstreamSource;
  const url = `${apiOrigin}/repos/${repository}/git/trees/${plan.tag}?recursive=1`;
  const body = await fetchChecked(url, fetcher, buildApiHeaders());
  const tree = readTree(JSON.parse(body));

  if (tree.truncated) throw new UpstreamFetchError(url, 'GitHub truncated the file tree');

  const paths = tree.entries
    .filter((entry) => entry.type === 'blob' && isPlanned(entry.path, plan.folders))
    .map((entry) => entry.path);

  if (paths.length === 0) throw new UpstreamFetchError(url, 'none of the planned folders exist');

  return paths;
};

const buildApiHeaders = (): Record<string, string> => {
  const token = process.env['GITHUB_TOKEN'];
  const accept = { accept: 'application/vnd.github+json' };

  return token === undefined ? accept : { ...accept, authorization: `Bearer ${token}` };
};

const isPlanned = (path: string, folders: string[]): boolean =>
  folders.some((folder) => path === folder || path.startsWith(`${folder}/`));

const readTree = (body: unknown): Tree => {
  const isObject = typeof body === 'object' && body !== null;
  const tree = isObject && 'tree' in body ? body.tree : [];
  const truncated = isObject && 'truncated' in body && body.truncated === true;
  const entries = Array.isArray(tree) ? tree.filter(isTreeEntry) : [];

  return { entries, truncated };
};

const isTreeEntry = (value: unknown): value is TreeEntry => {
  const isObject = typeof value === 'object' && value !== null;
  const hasPath = isObject && 'path' in value && typeof value.path === 'string';
  const hasType = isObject && 'type' in value && typeof value.type === 'string';

  return hasPath && hasType;
};

const fetchUpstreamFile = async (
  tag: string,
  path: string,
  fetcher: Fetcher,
): Promise<UpstreamFile> => {
  const { rawOrigin, repository } = upstreamSource;
  const url = `${rawOrigin}/${repository}/${tag}/${path}`;
  const content = await fetchChecked(url, fetcher, {});

  return { path, content };
};

const fetchChecked = async (
  url: string,
  fetcher: Fetcher,
  headers: Record<string, string>,
): Promise<string> => {
  const response = await fetcher(url, { headers });

  if (!response.ok) throw new UpstreamFetchError(url, `HTTP ${response.status}`);

  return response.text();
};
