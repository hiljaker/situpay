import { Module } from '@nestjs/common';
import { IdentityModule } from '../identity/auth.module';
import { PortalController } from './portal.controller';
import { PortalService } from './portal.service';

@Module({
  imports: [IdentityModule],
  controllers: [PortalController],
  providers: [PortalService],
})
export class PortalModule {}
