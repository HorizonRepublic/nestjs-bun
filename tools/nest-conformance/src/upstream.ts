import type { SyncPlan, UpstreamFile } from './types/sync.ts';

const repository = 'nestjs/nest';

interface TreeEntry {
  path: string;
  type: string;
}

/** Downloads the files of the planned upstream folders at the planned tag. */
export const fetchUpstreamFiles = async (plan: SyncPlan): Promise<UpstreamFile[]> => {
  const paths = await listUpstreamPaths(plan);

  return Promise.all(paths.map((path) => fetchUpstreamFile(plan.tag, path)));
};

/** The upstream LICENSE text, kept next to the copied files. */
export const fetchUpstreamLicense = async (tag: string): Promise<string> => {
  const license = await fetchUpstreamFile(tag, 'LICENSE');

  return license.content;
};

const listUpstreamPaths = async (plan: SyncPlan): Promise<string[]> => {
  const url = `https://api.github.com/repos/${repository}/git/trees/${plan.tag}?recursive=1`;
  const response = await fetch(url, { headers: { accept: 'application/vnd.github+json' } });
  const body: unknown = await response.json();
  const entries = readTreeEntries(body);

  return entries
    .filter((entry) => entry.type === 'blob' && isPlanned(entry.path, plan.folders))
    .map((entry) => entry.path);
};

const isPlanned = (path: string, folders: string[]): boolean =>
  folders.some((folder) => path === folder || path.startsWith(`${folder}/`));

const readTreeEntries = (body: unknown): TreeEntry[] => {
  const tree = typeof body === 'object' && body !== null && 'tree' in body ? body.tree : [];

  return Array.isArray(tree) ? tree.filter(isTreeEntry) : [];
};

const isTreeEntry = (value: unknown): value is TreeEntry =>
  typeof value === 'object' &&
  value !== null &&
  'path' in value &&
  typeof value.path === 'string' &&
  'type' in value &&
  typeof value.type === 'string';

const fetchUpstreamFile = async (tag: string, path: string): Promise<UpstreamFile> => {
  const response = await fetch(`https://raw.githubusercontent.com/${repository}/${tag}/${path}`);
  const content = await response.text();

  return { path, content };
};
