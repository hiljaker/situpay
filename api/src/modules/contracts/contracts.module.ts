import { Module } from '@nestjs/common';
import { IdentityModule } from '../identity/auth.module';
import { ContractsController } from './contracts.controller';
import { ContractsService } from './contracts.service';
import { NumberSequenceService } from './number-sequence.service';

@Module({
  imports: [IdentityModule],
  controllers: [ContractsController],
  providers: [ContractsService, NumberSequenceService],
  exports: [ContractsService, NumberSequenceService],
})
export class ContractsModule {}
