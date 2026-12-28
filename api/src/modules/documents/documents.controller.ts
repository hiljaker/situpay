import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import { Idempotent } from '../../platform/http/idempotency.interceptor';
import { CurrentAuth } from '../identity/current-auth.decorator';
import type { AuthContext } from '../identity/auth.types';
import { Roles } from '../identity/roles.decorator';
import { RolesGuard } from '../identity/roles.guard';
import { SessionAuthGuard } from '../identity/session-auth.guard';
import { DocumentsService } from './documents.service';
import type { DocumentView } from './documents.service';
import { ListDocumentsQueryDto } from './dto/list-documents.dto';
import { ReissueDocumentDto } from './dto/reissue-document.dto';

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

  @Get('documents/:documentId')
  @UseGuards(SessionAuthGuard, RolesGuard)
  @Roles(...DOCUMENT_READ_ROLES)
  get(
    @CurrentAuth() auth: AuthContext,
    @Param('documentId', ParseUUIDPipe) documentId: string,
  ): Promise<DocumentView> {
    return this.documents.getById(auth, documentId);
  }

  @Post('documents/:documentId/revisions')
  @Idempotent()
  @UseGuards(SessionAuthGuard, RolesGuard)
  @Roles('CONTRACTOR_ADMIN')
  reissue(
    @CurrentAuth() auth: AuthContext,
    @Param('documentId', ParseUUIDPipe) documentId: string,
    @Body() dto: ReissueDocumentDto,
  ): Promise<DocumentView> {
    return this.documents.reissue(auth, documentId, dto);
  }

  @Get('documents/:documentId/download')
  @UseGuards(SessionAuthGuard, RolesGuard)
  @Roles(...DOCUMENT_READ_ROLES)
  async download(
    @CurrentAuth() auth: AuthContext,
    @Param('documentId', ParseUUIDPipe) documentId: string,
    @Res() res: Response,
  ): Promise<void> {
    const url = await this.documents.getDownloadUrl(auth, documentId);
    res.redirect(302, url);
  }
}
