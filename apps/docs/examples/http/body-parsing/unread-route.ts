import type { NestBunApplication } from '@nestjs-bun/platform';

export const leaveImportsUnread = (app: NestBunApplication) => {
  // #region type
  app.useBodyParser('json', {
    type: (request) =>
      Boolean(request.is('json')) && !request.path.startsWith('/imports'),
  });
  // #endregion
};
