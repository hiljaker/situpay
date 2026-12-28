import { Module } from '@nestjs/common';
import { IdentityModule } from '../identity/auth.module';
import { TaxRuleSetsController } from './tax-rule-sets.controller';
import { TaxRuleSetsService } from './tax-rule-sets.service';

@Module({
  imports: [IdentityModule],
  controllers: [TaxRuleSetsController],
  providers: [TaxRuleSetsService],
  exports: [TaxRuleSetsService],
})
export class TaxModule {}
