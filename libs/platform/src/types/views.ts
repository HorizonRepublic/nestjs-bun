/**
 * What `app.setViewEngine()` takes, as `@fastify/view` does.
 *
 * @publicApi
 */
export interface BunViewOptions {
  /** The engine by its name, which decides the extension of its views too: `{ ejs }`. */
  readonly engine: Readonly<Record<string, unknown>>;

  /** The folder of the views, or several; without it those set before stay, "views" at first. */
  readonly root?: string | readonly string[];

  /** Same as `root`. */
  readonly templates?: string | readonly string[];

  /**
   * The extension of a view named without one: the name of the engine, but "hbs" for handlebars,
   * "njk" for nunjucks and "art" for art-template.
   */
  readonly viewExt?: string;

  /** What every view gets; `app.setLocal()` wins over it. */
  readonly defaultContext?: Readonly<Record<string, unknown>>;

  /** Goes to the engine. */
  readonly options?: Readonly<Record<string, unknown>>;

  /** Keeps compiled views; on when NODE_ENV is "production". */
  readonly production?: boolean;
}

export type ViewData = Readonly<Record<string, unknown>>;

export type RenderView = (data: ViewData) => Promise<string>;

/** What an engine is told next to the data. */
export interface ViewSettings {
  readonly roots: readonly string[];
  readonly extension: string;
  readonly options: ViewData;
  readonly isProduction: boolean;
}

/** A function of an engine; what it takes depends on the engine. */
export type ViewFunction = (...args: unknown[]) => unknown;
