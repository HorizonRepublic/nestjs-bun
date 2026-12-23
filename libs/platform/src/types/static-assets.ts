import type { Stats } from 'node:fs';

import type { BunHttpResponse } from '../adapters/bun-http-response.ts';
import type { SendFileOptions } from './send-file.ts';

/** Options of `app.useStaticAssets()`, by the names of `serve-static`. */
export interface StaticAssetsOptions extends Omit<SendFileOptions, 'root' | 'headers'> {
  /** The path the files are served below; "/" by default. */
  prefix?: string;

  /** Tried in turn when a file is missing: ["html"] serves "/about" from "about.html". */
  extensions?: readonly string[] | false;

  /** Whether a request without a file goes on to the routes, true by default. */
  fallthrough?: boolean;

  /** Whether a folder without a final "/" redirects to the path with it, true by default. */
  redirect?: boolean;

  /** Sets headers of its own right before a file is sent. */
  setHeaders?(this: void, response: BunHttpResponse, path: string, stats: Stats): void;
}
