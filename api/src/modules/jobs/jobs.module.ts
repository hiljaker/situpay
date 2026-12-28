import { Module } from '@nestjs/common';
import { MailService } from '../../platform/mail/mail.service';
import { JobHandlersRegistry } from './job-handlers.registry';
import { JobQueueService } from './job-queue.service';
import { WorkerService } from './worker.service';

@Module({
  providers: [MailService, JobQueueService, WorkerService, JobHandlersRegistry],
  exports: [JobQueueService, WorkerService, JobHandlersRegistry],
})
export class JobsModule {}
