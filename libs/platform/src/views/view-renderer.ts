import { resolve } from 'node:path';

import { UnsupportedFeatureError } from '../errors/unsupported-feature.error.ts';
import { ViewError } from '../errors/view.error.ts';
import type { RenderView, ViewData, BunViewOptions } from '../types/views.ts';
import { ViewEngine } from './view-engine.ts';
import { ViewFiles } from './view-files.ts';

/** Renders the views of `@Render()` with the engine the application chose. */
export class ViewRenderer {
  private static readonly defaultFolder = 'views';

  private static readonly extensions: ReadonlyMap<string, string> = new Map([
    ['handlebars', 'hbs'],
    ['nunjucks', 'njk'],
    ['art-template', 'art'],
  ]);

  private static readonly knownOptions: Readonly<Record<keyof BunViewOptions, true>> = {
    engine: true,
    root: true,
    templates: true,
    viewExt: true,
    defaultContext: true,
    options: true,
    production: true,
  };

  private readonly locals: Record<string, unknown> = {};
  private readonly compiled = new Map<string, RenderView>();
  private roots: readonly string[] = [resolve(ViewRenderer.defaultFolder)];
  private options: BunViewOptions | null = null;

  /** Takes the name of an installed engine, or the engine itself with its options. */
  public setEngine(engine: string | BunViewOptions): void {
    const options = typeof engine === 'string' ? { engine: { [engine]: undefined } } : engine;

    ViewRenderer.assertUsable(options);
    this.compiled.clear();
    this.options = options;

    const root = options.root ?? options.templates;

    // An empty text would mean the folder of the process; Nest keeps the default too
    if (root !== undefined && root !== '') this.setFolders(root);
  }

  public setFolders(folders: string | readonly string[]): void {
    this.compiled.clear();
    this.roots = [folders].flat().map((folder) => resolve(folder));
  }

  public setLocal(name: string, value: unknown): void {
    this.locals[name] = value;
  }

  /** The data wins over `setLocal()`, and that over the default context. */
  public async render(view: string, data: ViewData): Promise<string> {
    if (this.options === null) {
      throw new ViewError('@Render() needs a view engine: call app.setViewEngine() first');
    }

    const { defaultContext } = this.options;
    const render = this.compiled.get(view) ?? (await this.compile(view, this.options));

    try {
      return await render({ ...defaultContext, ...this.locals, ...data });
    } catch (error) {
      throw ViewRenderer.hideSource(error);
    }
  }

  private async compile(view: string, options: BunViewOptions): Promise<RenderView> {
    const [name = '', given] = ViewRenderer.readEngine(options);
    const extension = options.viewExt ?? ViewRenderer.extensions.get(name) ?? name;
    const isProduction = options.production ?? process.env['NODE_ENV'] === 'production';
    const engine = given ?? (await ViewEngine.load(name));

    ViewEngine.assertSupported(name, engine);

    const render = await ViewEngine.compile(
      engine,
      await ViewFiles.find(view, this.roots, extension),
      { roots: this.roots, extension, options: options.options ?? {}, isProduction },
    );

    // Or a name taken from requests could fill the memory with one file
    if (isProduction && ViewFiles.isPlain(view)) this.compiled.set(view, render);

    return render;
  }

  // Nest sends the message of these, to which ejs adds the path and lines of the view
  private static hideSource(error: unknown): unknown {
    const isSent =
      typeof error === 'object' &&
      error !== null &&
      'statusCode' in error &&
      (!(error instanceof Error) || 'expose' in error || 'code' in error);

    return isSent ? new ViewError('The view failed with an HTTP error', { cause: error }) : error;
  }

  private static assertUsable(options: BunViewOptions): void {
    for (const name of Object.keys(options)) {
      if (Object.hasOwn(ViewRenderer.knownOptions, name)) continue;

      throw new UnsupportedFeatureError(`The option "${name}" of setViewEngine()`);
    }

    const [name, engine] = ViewRenderer.readEngine(options);

    if (name === undefined) {
      throw new ViewError('setViewEngine() needs an engine, such as { engine: { ejs } }');
    }

    ViewEngine.assertSupported(name, engine);
  }

  private static readEngine({
    engine,
  }: Partial<BunViewOptions>): [name?: string, engine?: unknown] {
    return Object.entries(engine ?? {})[0] ?? [];
  }
}
