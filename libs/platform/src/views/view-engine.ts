import { dirname } from 'node:path';
import { isAnyArrayBuffer } from 'node:util/types';

import { UnsupportedFeatureError } from '../errors/unsupported-feature.error.ts';
import { ViewError } from '../errors/view.error.ts';
import type { RenderView, ViewData, ViewFunction, ViewSettings } from '../types/views.ts';

/** Calls the template engines, each in the way it knows. */
export abstract class ViewEngine {
  private static readonly nunjucks = 'nunjucks';

  /** Loads an engine from where the application is, as this package does not depend on it. */
  public static async load(name: string): Promise<unknown> {
    try {
      const loaded: { default?: unknown } = await import(ViewEngine.locate(name));

      return loaded.default ?? loaded;
    } catch (error) {
      throw new ViewError(`Cannot load the view engine "${name}"; is it installed?`, {
        cause: error,
      });
    }
  }

  // The entry file first: in a monorepo the process may run elsewhere
  private static locate(name: string): string {
    try {
      return Bun.resolveSync(name, dirname(Bun.main));
    } catch {
      return Bun.resolveSync(name, process.cwd());
    }
  }

  public static compile(given: unknown, file: string, settings: ViewSettings): Promise<RenderView> {
    return ViewEngine.compileWith(ViewEngine.open(given, settings), file, settings);
  }

  // The "eta" package gives a class, not an engine
  private static open(engine: unknown, { roots, options, isProduction }: ViewSettings): unknown {
    const { Eta: eta } = ViewEngine.readMembers(engine);

    return ViewEngine.isFunction(eta)
      ? Reflect.construct(eta, [{ views: roots[0], cache: isProduction, ...options }])
      : engine;
  }

  private static async compileWith(
    engine: unknown,
    file: string,
    settings: ViewSettings,
  ): Promise<RenderView> {
    if (ViewEngine.isFunction(engine)) return ViewEngine.renderAsExpress(engine, file, settings);

    const { __express: express, renderFile, compile } = ViewEngine.readMembers(engine);

    if (ViewEngine.isEjs(engine) && ViewEngine.isFunction(renderFile)) {
      return ViewEngine.renderEjs(renderFile.bind(engine), file, settings);
    }

    if (ViewEngine.isFunction(express)) {
      return ViewEngine.renderAsExpress(express.bind(engine), file, settings);
    }

    if (ViewEngine.isFunction(compile)) {
      const template: unknown = compile.call(engine, await Bun.file(file).text(), {
        ...settings.options,
        filename: file,
      });

      // An Eta template runs with its instance as "this"
      if (ViewEngine.isFunction(template)) {
        return async (data) => {
          // Handlebars reads its helpers and partials here, not in compile()
          const html = await template.call(engine, data, ViewEngine.readRuntime(file, settings));

          // A broken template must not look like an empty page
          if (html === undefined || html === null) {
            throw new ViewError('The compiled template has given nothing');
          }

          return ViewEngine.toText(html);
        };
      }
    }

    if (ViewEngine.isFunction(renderFile)) {
      return ViewEngine.renderAsExpress(renderFile.bind(engine), file, settings);
    }

    throw new ViewError('The view engine has no __express(), compile() or renderFile()');
  }

  // "data: true" is for compile(); at run time Handlebars wants an object there
  private static readRuntime(file: string, { options }: ViewSettings): ViewData {
    const { data, ...others } = options;

    return { ...others, ...(typeof data === 'object' ? { data } : {}), filepath: file };
  }

  /** Throws at startup for an engine that would only fail with the first view. */
  public static assertSupported(name: string, engine: unknown): void {
    const { Environment: environment } = ViewEngine.readMembers(engine);

    const isPackage = name === ViewEngine.nunjucks && !ViewEngine.isFunction(engine);

    if (isPackage || typeof environment === 'function') {
      throw new UnsupportedFeatureError(ViewEngine.nunjucks);
    }
  }

  private static renderAsExpress(
    render: ViewFunction,
    file: string,
    settings: ViewSettings,
  ): RenderView {
    return (data) =>
      ViewEngine.call((callback) =>
        render(file, ViewEngine.mergeOptions(data, settings), callback),
      );
  }

  // With the data alone, ejs would take options such as "delimiter" from it, and so from a request
  private static renderEjs(render: ViewFunction, file: string, settings: ViewSettings): RenderView {
    const options = {
      views: settings.roots,
      ...settings.options,
      cache: settings.isProduction,
    };

    return (data) =>
      ViewEngine.call((callback) =>
        render(file, ViewEngine.mergeOptions(data, settings), options, callback),
      );
  }

  // "settings" comes last: engines read their options from it, and the data may be of a request
  private static mergeOptions(data: ViewData, settings: ViewSettings): ViewData {
    const { roots, extension, options, isProduction } = settings;

    return {
      ...options,
      ...data,
      cache: isProduction,
      settings: {
        views: roots.length === 1 ? roots[0] : roots,
        'view engine': extension,
        'view options': options,
        'view cache': isProduction,
      },
    };
  }

  // An engine calls back, gives the text, or a promise of it
  private static call(
    render: (callback: (error: unknown, html?: unknown) => void) => unknown,
  ): Promise<string> {
    const { promise, resolve, reject } = Promise.withResolvers<string>();

    const wait = async (): Promise<void> => {
      const html = await render((error, text) => {
        if (error) reject(error);
        else resolve(typeof text === 'string' ? text : ViewEngine.readText(text));
      });

      // Whatever else an engine returns says nothing, as long as it may still call back
      if (ViewEngine.isText(html)) resolve(ViewEngine.toText(html));
    };

    wait().catch(reject);

    return promise;
  }

  // Nothing may be thrown into the callback of an engine: that would end the process
  private static readText(html: unknown): Promise<string> {
    const reading = ViewEngine.waitForText(html);

    // One that comes when the answer is settled already is nobody's, and may still fail
    reading.catch(() => undefined);

    return reading;
  }

  // Bytes are read at once, as an engine may use them again; ejs can give a promise
  private static async waitForText(html: unknown): Promise<string> {
    const isLate = ViewEngine.isFunction(ViewEngine.readMembers(html)['then']);

    return ViewEngine.toText(isLate ? await html : html);
  }

  // Nothing else: a function that still calls back may return whatever it likes, such as a timer
  private static isText(html: unknown): boolean {
    if (typeof html !== 'object' || html === null) return typeof html === 'string';
    if (Array.isArray(html) || html instanceof Error) return false;
    if (typeof html.toString !== 'function') return false;

    return ViewEngine.isBytes(html) || html.toString !== Object.prototype.toString;
  }

  private static isBytes(html: unknown): html is ArrayBufferView | ArrayBufferLike {
    return ArrayBuffer.isView(html) || isAnyArrayBuffer(html);
  }

  // Some engines give an object that stands for a text
  private static toText(html: unknown): string {
    if (ArrayBuffer.isView(html)) {
      return Buffer.from(html.buffer, html.byteOffset, html.byteLength).toString();
    }

    if (isAnyArrayBuffer(html)) return Buffer.from(html).toString();

    // oxlint-disable-next-line typescript/no-base-to-string -- the engine means it as a text
    return html === undefined || html === null ? '' : String(html);
  }

  private static isEjs(engine: unknown): boolean {
    const { __express: express, renderFile, resolveInclude } = ViewEngine.readMembers(engine);

    return renderFile === express && typeof resolveInclude === 'function';
  }

  private static readMembers(engine: unknown): Record<string, unknown> {
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- each member is checked where it is used
    return Object(engine) as Record<string, unknown>;
  }

  private static isFunction(value: unknown): value is ViewFunction {
    return typeof value === 'function';
  }
}
