import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { API_PREFIX } from '@sjbit/shared';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import pinoHttp from 'pino-http';
import { AppModule } from './app.module';
import type { Env } from './common/env';
import { createLogger, initSentry, PinoNestLogger } from './common/logger';

export const configureApp = (app: NestExpressApplication, env: Env) => {
  app.set('trust proxy', env.TRUST_PROXY);
  app.use(cookieParser());
  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'none'"],
          frameAncestors: ["'none'"],
        },
      },
      crossOriginOpenerPolicy: { policy: 'same-origin' },
      crossOriginResourcePolicy: { policy: 'same-origin' },
      referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
      hsts: env.NODE_ENV === 'production' ? { maxAge: 31_536_000, includeSubDomains: true } : false,
    }),
  );

  const allowedOrigin = new URL(env.APP_URL).origin;
  app.enableCors({
    origin: [allowedOrigin],
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'x-csrf-token', 'idempotency-key', 'x-dev-user'],
  });

  if (env.NODE_ENV !== 'test') {
    const logger = createLogger(env);
    app.useLogger(new PinoNestLogger(logger));
    app.use(pinoHttp({ logger }));
  }

  app.setGlobalPrefix(API_PREFIX.slice(1), {
    exclude: ['health', 'openapi.json'],
  });

  return app;
};

export const createConfiguredApp = async (env: Env): Promise<NestExpressApplication> => {
  initSentry(env);
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    rawBody: true,
    bufferLogs: env.NODE_ENV !== 'test',
    logger: env.NODE_ENV === 'test' ? false : undefined,
  });
  return configureApp(app, env);
};
