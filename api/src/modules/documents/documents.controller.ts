import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { CurrentAuth } from '../identity/current-auth.decorator';
import type { AuthContext } from '../identity/auth.types';
import { Roles } from '../identity/roles.decorator';
import { RolesGuard } from '../identity/roles.guard';
import { SessionAuthGuard } from '../identity/session-auth.guard';
import { DocumentsService } from './documents.service';
import type { DocumentView } from './documents.service';
import { ListDocumentsQueryDto } from './dto/list-documents.dto';

const DOCUMENT_READ_ROLES = [
  'CONTRACTOR_ADMIN',
  'QS_ENGINEER',
  'PROJECT_MANAGER',
  'FINANCE_AR',
  'OWNER_REVIEWER',
  'OWNER_VIEWER',
] as const;

@Controller()
export class DocumentsController {
  constructor(private readonly documents: DocumentsService) {}

  @Get('documents')
  @UseGuards(SessionAuthGuard, RolesGuard)
  @Roles(...DOCUMENT_READ_ROLES)
  list(
    @CurrentAuth() auth: AuthContext,
    @Query() query: ListDocumentsQueryDto,
  ): Promise<DocumentView[]> {
    return this.documents.listForEntity(auth, query);
  }
}
