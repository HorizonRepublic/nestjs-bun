import { Module } from '@nestjs/common';

import { LoginController } from './login.controller.ts';
import { PreferencesController } from './preferences.controller.ts';

@Module({ controllers: [LoginController, PreferencesController] })
export class AppModule {}
