import 'dotenv/config';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { hostname } from 'node:os';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module.js';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  const servedBy = process.env.APP_NAME ?? hostname();
  app.use((_req: IncomingMessage, res: ServerResponse, next: () => void) => {
    res.setHeader('X-Served-By', servedBy);
    next();
  });
  app.enableShutdownHooks();
  await app.listen(Number(process.env.PORT ?? 3000), '0.0.0.0');
}

await bootstrap();
