import { Module } from '@nestjs/common';
import { MailService } from '../../platform/mail/mail.service';
import { JobQueueService } from './job-queue.service';
import { WorkerService } from './worker.service';

@Module({
  providers: [MailService, JobQueueService, WorkerService],
  exports: [JobQueueService, WorkerService],
})
export class JobsModule {}
