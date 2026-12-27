import { join } from 'node:path';

import hbs from 'hbs';
import nunjucks from 'nunjucks';
import type { TemplateCallback } from 'nunjucks';

import type { NestBunApplication } from '@nestjs-bun/platform';

/** The variations of the page, each in place of the one in main.ts. */
export abstract class ViewExamples {
  public static useLayout(this: void, app: NestBunApplication): void {
    // #region layout
    app.setLocal('layout', 'layouts/app');
    app.setLocal('title', 'Cats');
    // #endregion
  }

  public static useOptions(this: void, app: NestBunApplication): void {
    // #region options
    app.setViewEngine({
      engine: { hbs },
      root: join(import.meta.dirname, '../views'),
      defaultContext: { breed: 'cat' },
    });
    // #endregion
  }

  public static useNunjucks(this: void, app: NestBunApplication): void {
    // #region nunjucks
    const environment = nunjucks.configure(
      join(import.meta.dirname, '../views'),
      {
        autoescape: true,
      },
    );

    app.setViewEngine({
      engine: {
        nunjucks: (
          file: string,
          data: object,
          done: TemplateCallback<string>,
        ) => {
          environment.render(file, data, done);
        },
      },
      viewExt: 'njk',
    });
    // #endregion
  }
}
