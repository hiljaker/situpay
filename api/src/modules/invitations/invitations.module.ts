import { Module } from '@nestjs/common';
import { IdentityModule } from '../identity/auth.module';
import { JobsModule } from '../jobs/jobs.module';
import { InvitationsController } from './invitations.controller';
import { InvitationsService } from './invitations.service';

@Module({
  imports: [IdentityModule, JobsModule],
  controllers: [InvitationsController],
  providers: [InvitationsService],
})
export class InvitationsModule {}
