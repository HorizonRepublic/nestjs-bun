/** One entry of a GitHub git tree. */
export interface TreeEntry {
  path: string;
  type: string;
}

/** A recursive GitHub git tree, as far as the sync reads it. */
export interface Tree {
  entries: TreeEntry[];
  truncated: boolean;
}
