import { Module } from '@nestjs/common';
import { IdentityModule } from '../identity/auth.module';
import { PolicyPresetsController } from './policy-presets.controller';
import { PolicyPresetsService } from './policy-presets.service';

@Module({
  imports: [IdentityModule],
  controllers: [PolicyPresetsController],
  providers: [PolicyPresetsService],
  exports: [PolicyPresetsService],
})
export class PolicyPresetsModule {}
