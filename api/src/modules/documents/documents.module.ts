import { Module } from '@nestjs/common';
import { JobsModule } from '../jobs/jobs.module';
import { DocumentRenderService } from './document-render.service';
import { VerifyController } from './verify.controller';
import { VerifyService } from './verify.service';
import { DocumentsController } from './documents.controller';
import { DocumentsService } from './documents.service';

@Module({
  imports: [JobsModule],
  controllers: [DocumentsController, VerifyController],
  providers: [DocumentsService, DocumentRenderService, VerifyService],
  exports: [DocumentsService],
})
export class DocumentsModule {}
