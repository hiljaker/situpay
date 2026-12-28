import { Module } from '@nestjs/common';
import { MailService } from '../../platform/mail/mail.service';
import { IdentityModule } from '../identity/auth.module';
import { InvitationsController } from './invitations.controller';
import { InvitationsService } from './invitations.service';

@Module({
  imports: [IdentityModule],
  controllers: [InvitationsController],
  providers: [InvitationsService, MailService],
})
export class InvitationsModule {}
