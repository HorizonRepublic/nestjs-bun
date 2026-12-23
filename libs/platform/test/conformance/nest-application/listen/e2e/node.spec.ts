// Copied from nestjs/nest v12.7.3, integration/nest-application/listen/e2e/node.spec.ts. MIT License, see LICENSE.
import { TargetAdapter } from '../../../http-adapters/src/adapters.js';
import { type INestApplication } from '@nestjs/common';
import { NodeAdapter } from '@nestjs/platform-node';
import { Test, TestingModule } from '@nestjs/testing';
import { AppModule } from '../src/app.module.js';

describe('Listen (Node Application)', () => {
  let testModule: TestingModule;
  let app: INestApplication;

  beforeEach(async () => {
    testModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = testModule.createNestApplication(new TargetAdapter());
  });

  afterEach(async () => {
    await app.close();
  });

  it('should resolve with httpServer on success', async () => {
    const response = await app.listen(3000);
    expect(response).toEqual(app.getHttpServer());
  });

  it('should reject if the port is not available', async () => {
    await app.listen(3000);
    const secondApp = testModule.createNestApplication(new TargetAdapter());
    await expect(secondApp.listen(3000)).rejects.toMatchObject({
      code: 'EADDRINUSE',
    });
  });

  it('should reject if there is an invalid host', async () => {
    await expect(app.listen(3000, '1')).rejects.toMatchObject({
      code: 'EADDRNOTAVAIL',
    });
  });
});
