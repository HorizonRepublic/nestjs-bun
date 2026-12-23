import { stat } from 'node:fs/promises';
import { basename, extname, isAbsolute, join, parse, relative, resolve, sep } from 'node:path';

import { ViewError } from '../errors/view.error.ts';

/** Finds the file of a view by its name, as Express does. */
export abstract class ViewFiles {
  private static readonly indexName = 'index';
  private static readonly parentFolder = '..';

  /** "users" is "users.ejs", then "users/index.ejs", in each folder in turn. */
  public static async find(
    view: string,
    roots: readonly string[],
    defaultExtension: string,
  ): Promise<string> {
    const extension = extname(view) || `.${defaultExtension}`;
    const name = extname(view) ? view : `${view}${extension}`;
    const { dir, base } = parse(name);
    const index = join(dir, basename(base, extension), `${ViewFiles.indexName}${extension}`);

    const candidates = [name, index].flatMap((candidate) =>
      roots
        .map((root) => ({ root, file: resolve(root, candidate) }))
        .filter(({ root, file }) => ViewFiles.isInside(root, file)),
    );

    const found = await Promise.all(candidates.map(({ file }) => ViewFiles.isFile(file)));
    const first = candidates[found.indexOf(true)];

    if (first === undefined) {
      throw new ViewError(`No view "${view}" in ${roots.map((root) => `"${root}"`).join(', ')}`);
    }

    return first.file;
  }

  // The name may come from the request
  private static isInside(root: string, file: string): boolean {
    const path = relative(root, file);

    return (
      path !== ViewFiles.parentFolder &&
      !path.startsWith(`${ViewFiles.parentFolder}${sep}`) &&
      !isAbsolute(path)
    );
  }

  private static async isFile(file: string): Promise<boolean> {
    try {
      return (await stat(file)).isFile();
    } catch {
      return false;
    }
  }
}
