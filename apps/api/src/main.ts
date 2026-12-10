import 'reflect-metadata';
import { createConfiguredApp } from './app.factory';
import { loadEnv } from './common/env';

async function bootstrap() {
  const env = loadEnv();
  const app = await createConfiguredApp(env);
  app.enableShutdownHooks();
  await app.listen(env.PORT);
}

void bootstrap();
