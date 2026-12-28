import { Module } from '@nestjs/common';
import { IdentityModule } from '../identity/auth.module';
import { MembersController, OrganizationsController } from './organizations.controller';
import { OrganizationsService } from './organizations.service';

@Module({
  imports: [IdentityModule],
  controllers: [OrganizationsController, MembersController],
  providers: [OrganizationsService],
  exports: [OrganizationsService],
})
export class OrganizationsModule {}
