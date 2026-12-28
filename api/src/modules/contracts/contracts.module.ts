import { Module } from '@nestjs/common';
import { IdentityModule } from '../identity/auth.module';
import { ContractsController } from './contracts.controller';
import { ContractsService } from './contracts.service';
import { SovImportController } from './sov-import.controller';
import { SovImportService } from './sov-import.service';
import { SovController } from './sov.controller';
import { SovService } from './sov.service';
import { NumberSequenceService } from './number-sequence.service';

@Module({
  imports: [IdentityModule],
  controllers: [ContractsController, SovController, SovImportController],
  providers: [ContractsService, NumberSequenceService, SovService, SovImportService],
  exports: [ContractsService, NumberSequenceService],
})
export class ContractsModule {}
