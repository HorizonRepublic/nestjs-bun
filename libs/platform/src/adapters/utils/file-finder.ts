import type { Stats } from 'node:fs';
import { extname, sep } from 'node:path';

import { HttpStatus } from '@nestjs/common';

import { SendFileError } from '../../errors/send-file.error.ts';
import type { FoundFile } from '../../types/found-file.ts';
import type { SendFileSettings } from '../../types/send-file.ts';
import { EmbeddedFile } from './embedded-file.ts';
import { FileAccess } from './file-access.ts';
import { FilePath } from './file-path.ts';
import { HttpErrors } from './http-errors.ts';

/** Finds the plain file a path stands for, or tells why there is none. */
export abstract class FileFinder {
  private static readonly missingCode = 'ENOENT';

  private static readonly missing: ReadonlySet<unknown> = new Set([
    'ENOENT',
    'ENOTDIR',
    'ENAMETOOLONG',
  ]);

  public static async find(path: string, settings: SendFileSettings): Promise<FoundFile> {
    try {
      return await FileFinder.findExact(path, settings);
    } catch (error) {
      const isMissing = error instanceof SendFileError && error.code === FileFinder.missingCode;
      const isNamed = extname(path || (settings.root ?? '')) === '' && !FileFinder.isFolder(path);

      if (!isMissing || !isNamed || settings.extensions.length === 0) throw error;

      return FileFinder.findNamed(
        settings.extensions.map((extension) => FilePath.extend(path, extension, settings)),
      );
    }
  }

  // The path of a URL ends with "/" on Windows too
  private static isFolder(path: string): boolean {
    return path.endsWith('/') || path.endsWith(sep);
  }

  private static async findExact(path: string, settings: SendFileSettings): Promise<FoundFile> {
    const resolved = FilePath.resolve(path, settings);

    if (!FileFinder.isFolder(path) || settings.index.length === 0) {
      return FileFinder.inspect(resolved);
    }

    return FileFinder.findFirst(
      settings.index.map((name) => FilePath.resolve(`${path}${name}`, settings)),
    );
  }

  private static async findNamed(paths: readonly string[]): Promise<FoundFile> {
    try {
      return await FileFinder.findFirst(paths);
    } catch (error) {
      if (!SendFileError.isDirectory(error)) throw error;

      // The folder is that of the longer name: the client did not ask for one
      throw new SendFileError(
        HttpStatus.NOT_FOUND,
        'The file to send does not exist',
        FileFinder.missingCode,
        error,
      );
    }
  }

  private static async findFirst([path = '', ...others]: readonly string[]): Promise<FoundFile> {
    try {
      return await FileFinder.inspect(path);
    } catch (error) {
      if (others.length === 0) throw error;

      // One that is there and cannot be read is not missing
      if (!FileFinder.isMissing(error) && (await FileFinder.isFile(path))) throw error;

      return FileFinder.findFirst(others);
    }
  }

  private static async isFile(path: string): Promise<boolean> {
    try {
      return (await Bun.file(path).stat()).isFile();
    } catch {
      return false;
    }
  }

  private static isMissing(error: unknown): boolean {
    if (!(error instanceof SendFileError)) return false;

    const status: number = error.statusCode;

    return status < HttpErrors.lowestServerError;
  }

  private static async inspect(path: string): Promise<FoundFile> {
    const file = await FileFinder.open(path);
    const { stats } = file;

    if (stats.isDirectory()) {
      throw new SendFileError(
        HttpStatus.NOT_FOUND,
        'The file to send is a directory',
        SendFileError.directoryCode,
      );
    }

    // A pipe or a device may never end
    if (!stats.isFile()) {
      throw new SendFileError(HttpStatus.NOT_FOUND, 'The file to send is no plain file');
    }

    return file;
  }

  private static async open(path: string): Promise<FoundFile> {
    try {
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- none for an embedded file
      const stats = (await Bun.file(path).stat()) as Stats | undefined;

      if (stats === undefined) {
        return { path, stats: await EmbeddedFile.readStats(path), isEmbedded: true };
      }

      // Nobody reads a folder, and one that cannot be listed may still be entered
      if (stats.isFile()) await FileAccess.assertReadable(path, stats);

      return { path, stats, isEmbedded: false };
    } catch (error) {
      const code = error instanceof Error && 'code' in error ? String(error.code) : undefined;

      throw FileFinder.missing.has(code)
        ? new SendFileError(HttpStatus.NOT_FOUND, 'The file to send does not exist', code, error)
        : new SendFileError(
            HttpStatus.INTERNAL_SERVER_ERROR,
            'The file to send cannot be read',
            code,
            error,
          );
    }
  }
}
