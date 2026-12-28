import { Controller, Get, Param, UseGuards } from '@nestjs/common';
import { CurrentAuth } from '../identity/current-auth.decorator';
import type { AuthContext } from '../identity/auth.types';
import { Roles } from '../identity/roles.decorator';
import { RolesGuard } from '../identity/roles.guard';
import { SessionAuthGuard } from '../identity/session-auth.guard';
import { CertificatesService } from './certificates.service';
import type { CertificateView } from './certificates.service';

const CERTIFICATE_READ_ROLES = [
  'CONTRACTOR_ADMIN',
  'QS_ENGINEER',
  'PROJECT_MANAGER',
  'FINANCE_AR',
  'OWNER_REVIEWER',
  'OWNER_VIEWER',
] as const;

@Controller()
export class CertificatesController {
  constructor(private readonly certificates: CertificatesService) {}

  @Get('contracts/:contractId/certificates')
  @UseGuards(SessionAuthGuard, RolesGuard)
  @Roles(...CERTIFICATE_READ_ROLES)
  list(
    @CurrentAuth() auth: AuthContext,
    @Param('contractId') contractId: string,
  ): Promise<CertificateView[]> {
    return this.certificates.list(auth, contractId);
  }

  @Get('certificates/:certificateId')
  @UseGuards(SessionAuthGuard, RolesGuard)
  @Roles(...CERTIFICATE_READ_ROLES)
  get(
    @CurrentAuth() auth: AuthContext,
    @Param('certificateId') certificateId: string,
  ): Promise<CertificateView> {
    return this.certificates.get(auth, certificateId);
  }
}
