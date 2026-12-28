import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { WorkerService } from './modules/jobs/worker.service';
import { PinoNestLogger, pinoLogger } from './platform/observability/logger';

async function bootstrap(): Promise<void> {
  const app = await NestFactory.createApplicationContext(AppModule, {
    logger: new PinoNestLogger(),
  });
  const worker = app.get(WorkerService);
  worker.start();
  pinoLogger.info({ event: 'worker_started', pid: process.pid }, 'Situpay worker started');

  let shuttingDown = false;
  const shutdown = async (signal: string): Promise<void> => {
    if (shuttingDown) {
      return;
    }
    shuttingDown = true;
    pinoLogger.info({ event: 'worker_stopping', signal }, 'Stopping Situpay worker');
    await worker.stop();
    await app.close();
    process.exit(0);
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

void bootstrap();
