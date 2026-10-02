import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module';
import { configureHttp } from './common/http/configure-http';
import { loadConfig } from './infrastructure/config/config';
import type { Config } from './infrastructure/config/config';

export interface AppOptions {
  config?: Partial<Config>;
}

export async function createApp(options: AppOptions = {}): Promise<NestExpressApplication> {
  const config = loadConfig(options.config);
  const app = await NestFactory.create<NestExpressApplication>(AppModule.register(config), {
    bodyParser: false,
    logger: false,
    abortOnError: false,
  });
  try {
    configureHttp(app, config);
    await app.init();
    return app;
  } catch (error) {
    await app.close();
    throw error;
  }
}
