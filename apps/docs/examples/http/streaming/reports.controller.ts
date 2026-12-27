/* oxlint-disable eslint/no-await-in-loop -- one report after the other */
import { Controller, Get, Logger, Req } from '@nestjs/common';

import type { BunHttpRequest } from '@nestjs-bun/platform';

const { REPORTS_URL = 'http://localhost:4000' } = process.env;

@Controller('reports')
export class ReportsController {
  private readonly logger = new Logger(ReportsController.name);

  // #region report
  @Get()
  async *read(@Req() { signal }: BunHttpRequest) {
    try {
      for (const year of [2024, 2025, 2026]) {
        const report = await fetch(`${REPORTS_URL}/${year}`, { signal });

        yield await report.text();
      }
    } finally {
      if (signal.aborted) this.logger.log('The client has disconnected');
    }
  }
  // #endregion
}
