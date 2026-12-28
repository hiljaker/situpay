import { Module } from '@nestjs/common';
import { JobsModule } from '../jobs/jobs.module';
import { DocumentRenderService } from './document-render.service';
import { DocumentsController } from './documents.controller';
import { DocumentsService } from './documents.service';

@Module({
  imports: [JobsModule],
  controllers: [DocumentsController],
  providers: [DocumentsService, DocumentRenderService],
  exports: [DocumentsService],
})
export class DocumentsModule {}
