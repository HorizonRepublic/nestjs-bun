import { isAbsolute, join, normalize, resolve, sep } from 'node:path';

import { HttpStatus } from '@nestjs/common';

import { InvalidSendFileError } from '../../errors/invalid-send-file.error.ts';
import { SendFileError } from '../../errors/send-file.error.ts';
import type { SendFileSettings } from '../../types/send-file.ts';

/**
 * Finds the file a path stands for, as the `send` package does.
 *
 * Why: the path often comes from the request, and must not lead out of the root.
 */
export abstract class FilePath {
  // Also with the slash of Windows, which no name needs
  private static readonly parentFolder = /(?:^|[\\/])\.\.(?:[\\/]|$)/;
  private static readonly nullByte = '\0';
  private static readonly hidden = '.';

  /** Throws where the caller made a mistake, not the client. */
  public static assertUsable(path: unknown, { root }: SendFileSettings): asserts path is string {
    if (typeof path !== 'string' || path === '') {
      throw new InvalidSendFileError('path', 'a text');
    }

    if (root === null && !isAbsolute(path)) {
      throw new InvalidSendFileError('path', 'an absolute path, or the option "root"');
    }
  }

  /** An absolute path; the file may still be missing. */
  public static resolve(path: string, { root, dotfiles }: SendFileSettings): string {
    if (path.includes(FilePath.nullByte)) {
      throw new SendFileError(HttpStatus.BAD_REQUEST, 'The path of a file has a null byte');
    }

    // Without a root the application chose the folder, so nothing may lead out of it
    const inside = root === null ? path : normalize(`.${sep}${path}`);

    if (FilePath.parentFolder.test(inside)) {
      throw new SendFileError(HttpStatus.FORBIDDEN, 'The path of a file leads out of its folder');
    }

    const names = normalize(inside).split(sep);

    if (dotfiles !== 'allow' && names.some((name) => FilePath.isHidden(name))) {
      throw new SendFileError(
        dotfiles === 'deny' ? HttpStatus.FORBIDDEN : HttpStatus.NOT_FOUND,
        'The path of a file has a name that starts with a dot',
      );
    }

    // Not resolve() for a root: the slash at the end asks for the index
    if (root === null) return FilePath.keepSlash(resolve(path), path);

    // The root itself, which may be a file
    return normalize(path === '' ? root : join(root, inside));
  }

  /** The same with an extension, which the root itself takes when the path is empty. */
  public static extend(path: string, extension: string, settings: SendFileSettings): string {
    const { root } = settings;

    return path === '' && root !== null
      ? `${resolve(root)}.${extension}`
      : FilePath.resolve(`${path}.${extension}`, settings);
  }

  private static keepSlash(resolved: string, path: string): string {
    return path.endsWith(sep) && !resolved.endsWith(sep) ? `${resolved}${sep}` : resolved;
  }

  private static isHidden(name: string): boolean {
    return name.length > 1 && name.startsWith(FilePath.hidden);
  }
}
